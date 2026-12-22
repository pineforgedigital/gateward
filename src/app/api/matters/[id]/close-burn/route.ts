import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { matterIdSchema } from "@/lib/matters/validation";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  deleteRoomPrefixObjects,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class CloseBurnError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const userId = authResult.auth.user.id;

  const { id: matterId } = await context.params;
  if (!matterIdSchema.safeParse(matterId).success) {
    return jsonNoStore({ error: "Invalid matter identifier." }, 400);
  }

  const matterLookup = await query<{
    id: string;
    creator_user_id: string;
    organization_id: string | null;
    status: "active" | "closed" | "burned";
  }>(
    `SELECT id, creator_user_id, organization_id, status
     FROM matters
     WHERE id = $1
     LIMIT 1`,
    [matterId],
  );
  const foundMatter = matterLookup.rows[0];
  if (!foundMatter) {
    return jsonNoStore({ error: "Matter not found." }, 404);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    foundMatter.organization_id,
  );
  if (scopeDenied) return scopeDenied;

  if (foundMatter.organization_id === null) {
    if (foundMatter.creator_user_id !== userId) {
      return jsonNoStore({ error: "Access denied." }, 403);
    }
  } else {
    const memRes = await query<{ role: string }>(
      `SELECT role
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [foundMatter.organization_id, userId],
    );
    const role = memRes.rows[0]?.role ?? null;
    if (
      !role ||
      (foundMatter.creator_user_id !== userId &&
        role !== "owner" &&
        role !== "admin")
    ) {
      return jsonNoStore(
        {
          error:
            "Only the creator or an organization owner/admin can burn this matter.",
        },
        403,
      );
    }
    const mfaDenied = await assertOrgMemberMfa(
      userId,
      foundMatter.organization_id,
    );
    if (mfaDenied) return mfaDenied;
  }

  // Purge S3/BYOS objects cleanly outside Postgres transactions first,
  // covering BOTH directly linked transfers AND inbound transfers inside linked dropboxes.
  const [transfersToPurge, roomsToPurge] = await Promise.all([
    query<{ id: string; storage_org_id: string | null }>(
      `SELECT id, storage_org_id
       FROM transfers
       WHERE storage_purged_at IS NULL
         AND (
           matter_id = $1
           OR dropbox_id IN (SELECT id FROM dropboxes WHERE matter_id = $1)
         )`,
      [matterId],
    ),
    query<{ id: string; storage_org_id: string | null }>(
      `SELECT id, storage_org_id
       FROM exchange_rooms
       WHERE matter_id = $1
         AND storage_purged_at IS NULL`,
      [matterId],
    ),
  ]);

  for (const t of transfersToPurge.rows) {
    await deleteTransferPrefixObjects(t.id, t.storage_org_id);
  }
  for (const r of roomsToPurge.rows) {
    await deleteRoomPrefixObjects(r.id, r.storage_org_id);
  }

  const ipHash = hashClientIp(request);

  try {
    const outcome = await withTransaction(async (client) => {
      const lockRes = await client.query<{
        id: string;
        creator_user_id: string;
        organization_id: string | null;
        status: "active" | "closed" | "burned";
        burned_at: Date | null;
      }>(
        `SELECT id, creator_user_id, organization_id, status, burned_at
         FROM matters
         WHERE id = $1
         FOR UPDATE`,
        [matterId],
      );
      const locked = lockRes.rows[0];
      if (!locked) {
        throw new CloseBurnError(404, "Matter not found.");
      }

      if (locked.status === "burned") {
        return {
          alreadyBurned: true as const,
          burnedAt: locked.burned_at
            ? locked.burned_at.toISOString()
            : new Date().toISOString(),
          purgedTransfers: 0,
          closedDropboxes: 0,
          burnedRooms: 0,
        };
      }

      const burnMatterRes = await client.query<{ burned_at: Date }>(
        `UPDATE matters
         SET status = 'burned',
             burned_at = NOW(),
             encrypted_matter_meta = $2,
             updated_at = NOW()
         WHERE id = $1
         RETURNING burned_at`,
        [matterId, Buffer.alloc(0)],
      );
      const burnedAtIso =
        burnMatterRes.rows[0]?.burned_at.toISOString() ??
        new Date().toISOString();

      await client.query(`DELETE FROM matter_key_envelopes WHERE matter_id = $1`, [
        matterId,
      ]);

      const closedDropboxesRes = await client.query<{ id: string }>(
        `UPDATE dropboxes
         SET status = 'closed',
             reminder_email = NULL,
             reminder_scrubbed_at = CASE
               WHEN reminder_email IS NOT NULL THEN COALESCE(reminder_scrubbed_at, NOW())
               ELSE reminder_scrubbed_at
             END
         WHERE matter_id = $1
           AND status = 'active'
         RETURNING id`,
        [matterId],
      );

      await client.query(
        `UPDATE dispatch_batches
         SET status = 'revoked',
             revoked_at = COALESCE(revoked_at, NOW())
         WHERE matter_id = $1
           AND status = 'active'`,
        [matterId],
      );

      // Shred all linked transfers (direct matter_id OR uploaded into a dropbox under this matter).
      const burnedTransfersRes = await client.query<{
        id: string;
        prev_status: string;
      }>(
        `UPDATE transfers
         SET status = 'burned',
             server_key_share = NULL,
             encrypted_sender_label = NULL,
             reminder_email = NULL,
             reminder_scrubbed_at = CASE
               WHEN reminder_email IS NOT NULL THEN COALESCE(reminder_scrubbed_at, NOW())
               ELSE reminder_scrubbed_at
             END,
             storage_purged_at = NOW(),
             burn_grace_until = NULL
         WHERE (
           matter_id = $1
           OR dropbox_id IN (SELECT id FROM dropboxes WHERE matter_id = $1)
         )
           AND (status <> 'burned' OR storage_purged_at IS NULL)
         RETURNING id, status AS prev_status`,
        [matterId],
      );

      const burnedTransferIds = burnedTransfersRes.rows.map((r) => r.id);
      if (burnedTransferIds.length > 0) {
        await client.query(
          `DELETE FROM transfer_chunks WHERE transfer_id = ANY($1::uuid[])`,
          [burnedTransferIds],
        );
        await client.query(
          `DELETE FROM transfer_otps WHERE transfer_id = ANY($1::uuid[])`,
          [burnedTransferIds],
        );
        await client.query(
          `DELETE FROM transfer_key_envelopes WHERE transfer_id = ANY($1::uuid[])`,
          [burnedTransferIds],
        );
        await client.query(
          `DELETE FROM quorum_ceremonies WHERE transfer_id = ANY($1::uuid[])`,
          [burnedTransferIds],
        );
        for (const tid of burnedTransferIds) {
          await insertAuditEvent(client, {
            transferId: tid,
            actorUserId: userId,
            eventType: "burned_manual",
            ipHash,
          });
        }
      }

      const burnedRoomsRes = await client.query<{ id: string }>(
        `UPDATE exchange_rooms
         SET status = 'burned',
             burned_at = COALESCE(burned_at, NOW()),
             storage_purged_at = NOW(),
             encrypted_room_meta = $2
         WHERE matter_id = $1
           AND (status <> 'burned' OR storage_purged_at IS NULL)
         RETURNING id`,
        [matterId, Buffer.alloc(0)],
      );

      const burnedRoomIds = burnedRoomsRes.rows.map((r) => r.id);
      if (burnedRoomIds.length > 0) {
        await client.query(
          `DELETE FROM room_key_envelopes WHERE room_id = ANY($1::uuid[])`,
          [burnedRoomIds],
        );
        await client.query(
          `DELETE FROM room_item_chunks
           WHERE item_id IN (
             SELECT id FROM room_items WHERE room_id = ANY($1::uuid[])
           )`,
          [burnedRoomIds],
        );
        await client.query(
          `UPDATE room_items
           SET status = 'purged',
               encrypted_metadata = $2,
               encrypted_note = NULL
           WHERE room_id = ANY($1::uuid[])`,
          [burnedRoomIds, Buffer.alloc(0)],
        );
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: locked.organization_id ? "org" : "user",
        scopeId: locked.organization_id ?? locked.creator_user_id,
        actorUserId: userId,
        eventType: "matter.burned",
        targetId: matterId,
        metadata: {
          purged_transfers: burnedTransferIds.length,
          closed_dropboxes: closedDropboxesRes.rowCount ?? 0,
          burned_rooms: burnedRoomIds.length,
        },
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: locked.organization_id ? null : locked.creator_user_id,
        organizationId: locked.organization_id,
        eventType: "matter.burned",
        data: {
          matter_id: matterId,
          organization_id: locked.organization_id,
          purged_transfers: burnedTransferIds.length,
          closed_dropboxes: closedDropboxesRes.rowCount ?? 0,
          burned_rooms: burnedRoomIds.length,
        },
      });

      return {
        alreadyBurned: false as const,
        burnedAt: burnedAtIso,
        purgedTransfers: burnedTransferIds.length,
        closedDropboxes: closedDropboxesRes.rowCount ?? 0,
        burnedRooms: burnedRoomIds.length,
      };
    });

    return jsonNoStore({
      ok: true,
      matter_id: matterId,
      status: "burned",
      already_burned: outcome.alreadyBurned,
      burned_at: outcome.burnedAt,
      purged_transfers: outcome.purgedTransfers,
      closed_dropboxes: outcome.closedDropboxes,
      burned_rooms: outcome.burnedRooms,
    });
  } catch (err) {
    if (err instanceof CloseBurnError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
