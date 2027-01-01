import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { batchIdSchema } from "@/lib/batches/validation";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class RevokeAccessError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly overrideResponse?: Response,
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
  const session = authResult.auth;

  const { id: batchId } = await context.params;
  if (!batchIdSchema.safeParse(batchId).success) {
    return jsonNoStore({ error: "Invalid batch identifier." }, 400);
  }

  const ipHash = hashClientIp(request);

  try {
    const result = await withTransaction(async (client) => {
      const batchRes = await client.query<{
        id: string;
        creator_user_id: string;
        organization_id: string | null;
        mode: string;
        status: string;
        member_role: string | null;
        member_status: string | null;
      }>(
        `SELECT
           b.id,
           b.creator_user_id,
           b.organization_id,
           b.mode,
           b.status,
           om.role AS member_role,
           om.status AS member_status
         FROM dispatch_batches b
         LEFT JOIN organization_members om
           ON om.organization_id = b.organization_id
          AND om.user_id = $2
         WHERE b.id = $1
         FOR UPDATE OF b`,
        [batchId, session.user.id],
      );

      const batch = batchRes.rows[0];
      if (!batch) {
        throw new RevokeAccessError(404, "Dispatch batch not found.");
      }

      const isAuthorized = batch.organization_id
        ? batch.member_status === "active" &&
          (batch.creator_user_id === session.user.id ||
            batch.member_role === "owner" ||
            batch.member_role === "admin")
        : batch.creator_user_id === session.user.id;
      if (!isAuthorized) {
        throw new RevokeAccessError(404, "Dispatch batch not found.");
      }
      if (assertApiKeyOrgAccess(session, batch.organization_id)) {
        throw new RevokeAccessError(
          403,
          "API key is restricted to a different organization scope.",
        );
      }
      if (batch.organization_id) {
        const mfaDenied = await assertOrgMemberMfa(
          session.user.id,
          batch.organization_id,
          client,
        );
        if (mfaDenied) {
          throw new RevokeAccessError(
            mfaDenied.status,
            "Organization MFA required.",
            mfaDenied,
          );
        }
      }

      if (batch.status === "revoked") {
        return {
          alreadyRevoked: true as const,
          burnedTransfers: [] as { id: string; storage_org_id: string | null }[],
          closedDropboxes: 0,
        };
      }

      // Burn strictly remaining unviewed pending/active transfers; preserve already-viewed records.
      const remainingRes = await client.query<{
        id: string;
        storage_org_id: string | null;
      }>(
        `SELECT id, storage_org_id
         FROM transfers
         WHERE batch_id = $1
           AND status IN ('pending', 'active')
           AND download_count = 0
         FOR UPDATE`,
        [batch.id],
      );

      const burnedIds = remainingRes.rows.map((r) => r.id);
      if (burnedIds.length > 0) {
        await client.query(
          `UPDATE transfers
           SET status = 'burned',
               server_key_share = NULL,
               encrypted_sender_label = NULL,
               reminder_email = NULL,
               reminder_scrubbed_at = CASE
                 WHEN reminder_email IS NOT NULL THEN COALESCE(reminder_scrubbed_at, NOW())
                 ELSE reminder_scrubbed_at
               END,
               burn_grace_until = NULL
           WHERE id = ANY($1::uuid[])`,
          [burnedIds],
        );

        await client.query(
          `DELETE FROM transfer_chunks WHERE transfer_id = ANY($1::uuid[])`,
          [burnedIds],
        );
        await client.query(
          `DELETE FROM transfer_otps WHERE transfer_id = ANY($1::uuid[])`,
          [burnedIds],
        );
        await client.query(
          `DELETE FROM transfer_key_envelopes WHERE transfer_id = ANY($1::uuid[])`,
          [burnedIds],
        );

        for (const tid of burnedIds) {
          await insertAuditEvent(client, {
            transferId: tid,
            actorUserId: session.user.id,
            eventType: "burned_manual",
            ipHash,
          });
        }
      }

      const closedDropboxesRes = await client.query<{ id: string }>(
        `UPDATE dropboxes
         SET status = 'closed',
             reminder_email = NULL,
             reminder_scrubbed_at = CASE
               WHEN reminder_email IS NOT NULL THEN COALESCE(reminder_scrubbed_at, NOW())
               ELSE reminder_scrubbed_at
             END
         WHERE batch_id = $1
           AND status = 'active'
         RETURNING id`,
        [batch.id],
      );

      await client.query(
        `UPDATE dispatch_batches
         SET status = 'revoked',
             revoked_at = NOW()
         WHERE id = $1`,
        [batch.id],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: batch.organization_id ? "org" : "user",
        scopeId: batch.organization_id ?? batch.creator_user_id,
        actorUserId: session.user.id,
        eventType: "batch.revoked",
        targetId: batch.id,
        metadata: {
          burned_transfers: burnedIds.length,
          closed_dropboxes: closedDropboxesRes.rowCount ?? 0,
        },
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: batch.organization_id ? null : batch.creator_user_id,
        organizationId: batch.organization_id,
        eventType: "batch.revoked",
        data: {
          batch_id: batch.id,
          burned_transfers: burnedIds.length,
          closed_dropboxes: closedDropboxesRes.rowCount ?? 0,
          organization_id: batch.organization_id,
        },
      });

      return {
        alreadyRevoked: false as const,
        burnedTransfers: remainingRes.rows,
        closedDropboxes: closedDropboxesRes.rowCount ?? 0,
      };
    });

    if (result.burnedTransfers.length > 0) {
      const purgedIds: string[] = [];
      await Promise.all(
        result.burnedTransfers.map(async (t) => {
          const ok = await deleteTransferPrefixObjects(t.id, t.storage_org_id)
            .then(() => true)
            .catch(() => false);
          if (ok) purgedIds.push(t.id);
        }),
      );
      if (purgedIds.length > 0) {
        await query(
          `UPDATE transfers
           SET storage_purged_at = COALESCE(storage_purged_at, NOW())
           WHERE id = ANY($1::uuid[])`,
          [purgedIds],
        ).catch(() => undefined);
      }
    }

    return jsonNoStore({
      ok: true,
      already_revoked: result.alreadyRevoked,
      burned_transfers: result.burnedTransfers.length,
      closed_dropboxes: result.closedDropboxes,
    });
  } catch (err) {
    if (err instanceof RevokeAccessError) {
      return err.overrideResponse ?? jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
