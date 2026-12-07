import { assertTransferApiKeyOrgAccess, type AuthContext } from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export interface OwnedBurnTransferRow {
  id: string;
  sender_id: string | null;
  recipient_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  organization_id: string | null;
  resolved_org_id: string | null;
  storage_org_id: string | null;
  chunk_count: number;
  status: string;
  storage_purged_at: Date | null;
}

export type ExecuteTransferBurnResult =
  | {
      readonly ok: true;
      readonly transferUuid: string;
      readonly status: "burned";
      readonly purged: boolean;
      readonly storagePurgedAt: string | null;
    }
  | {
      readonly ok: false;
      readonly status: 403 | 404 | 409;
      readonly error: string;
      readonly mfaResponse?: Response;
    };

/**
 * Shared RBAC + zero-knowledge shred + S3 cleanup + audit execution path used
 * by both `POST /api/transfers/[id]/burn` and `POST /api/transfers/bulk-burn`.
 */
export async function executeManualTransferBurn(params: {
  transferId: string;
  auth: AuthContext;
  ipHash: string;
}): Promise<ExecuteTransferBurnResult> {
  const { transferId, auth, ipHash } = params;

  const lookup = await query<OwnedBurnTransferRow>(
    `SELECT
       t.id,
       t.sender_id,
       t.recipient_id,
       t.direction,
       d.organization_id,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) AS resolved_org_id,
       t.storage_org_id,
       t.chunk_count,
       t.status,
       t.storage_purged_at
     FROM transfers t
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
       AND (
         t.sender_id = $2
         OR (COALESCE(t.organization_id, d.organization_id) IS NULL AND t.recipient_id = $2)
         OR (
           COALESCE(t.organization_id, d.organization_id) IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = COALESCE(t.organization_id, d.organization_id)
               AND om.user_id = $2
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
       )
     LIMIT 1`,
    [transferId, auth.user.id],
  );

  const row = lookup.rows[0];
  if (!row) {
    return { ok: false, status: 404, error: "Transfer not found." };
  }

  const scopeDenied = assertTransferApiKeyOrgAccess(auth, {
    direction: row.direction,
    resolvedOrgId: row.resolved_org_id,
  });
  if (scopeDenied) {
    return {
      ok: false,
      status: 403,
      error: "API key is restricted to a different organization scope.",
      mfaResponse: scopeDenied,
    };
  }

  if (row.direction !== "contact_drop" && row.resolved_org_id) {
    const mfaDenied = await assertOrgMemberMfa(auth.user.id, row.resolved_org_id);
    if (mfaDenied) {
      return {
        ok: false,
        status: 403,
        error: "Organization MFA required.",
        mfaResponse: mfaDenied,
      };
    }
  }

  if (row.status === "burned" && row.storage_purged_at !== null) {
    return {
      ok: true,
      transferUuid: row.id,
      status: "burned",
      purged: true,
      storagePurgedAt: row.storage_purged_at.toISOString(),
    };
  }

  const marked = await query<{ status: string }>(
    `UPDATE transfers t
     SET status = 'burned',
         server_key_share = NULL
     WHERE t.id = $1
       AND t.status IN ('pending', 'active', 'burned')
       AND (
         t.sender_id = $2
         OR EXISTS (
           SELECT 1
           FROM dropboxes d
           LEFT JOIN organization_members om
             ON om.organization_id = d.organization_id
            AND om.user_id = $2
            AND om.status = 'active'
           WHERE d.id = t.dropbox_id
             AND (
               (d.organization_id IS NULL AND t.organization_id IS NULL AND t.recipient_id = $2)
               OR (d.organization_id IS NOT NULL AND om.role IN ('owner', 'admin'))
             )
         )
         OR (
           t.organization_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = t.organization_id
               AND om.user_id = $2
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
         OR (t.dropbox_id IS NULL AND t.organization_id IS NULL AND t.recipient_id = $2)
       )
     RETURNING t.status`,
    [row.id, auth.user.id],
  );

  if (marked.rowCount === 0) {
    return {
      ok: false,
      status: 409,
      error: "Transfer has already expired and cannot be manually burned.",
    };
  }

  let storageDeleted = false;
  try {
    await deleteTransferPrefixObjects(row.id, row.storage_org_id);
    storageDeleted = true;
  } catch {
    // Access is already burned in DB and server_key_share is shredded; 60s reaper cleans storage if degraded.
  }

  const purgedAt = await withTransaction(async (client) => {
    const updated = await client.query<{ storage_purged_at: Date | null }>(
      `UPDATE transfers
       SET storage_purged_at = CASE WHEN $2::boolean THEN COALESCE(storage_purged_at, NOW()) ELSE storage_purged_at END,
           burn_grace_until = NULL,
           server_key_share = NULL,
           reminder_email = NULL,
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
       WHERE id = $1
       RETURNING storage_purged_at`,
      [row.id, storageDeleted],
    );

    await client.query(`DELETE FROM transfer_chunks WHERE transfer_id = $1`, [
      row.id,
    ]);
    await client.query(`DELETE FROM transfer_otps WHERE transfer_id = $1`, [
      row.id,
    ]);
    await client.query(
      `DELETE FROM transfer_key_envelopes WHERE transfer_id = $1`,
      [row.id],
    );
    await client.query(
      `DELETE FROM transfer_acknowledgements WHERE transfer_id = $1`,
      [row.id],
    );
    await client.query(
      `DELETE FROM quorum_ceremonies WHERE transfer_id = $1`,
      [row.id],
    );

    if (row.storage_purged_at === null) {
      await insertAuditEvent(client, {
        transferId: row.id,
        actorUserId: auth.user.id,
        eventType: "burned_manual",
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: row.sender_id ?? row.recipient_id,
        organizationId: row.resolved_org_id,
        eventType: "transfer.burned",
        data: {
          transfer_id: row.id,
          direction: row.direction,
          reason: "manual_burn",
        },
      });
    }

    return updated.rows[0]?.storage_purged_at ?? null;
  });

  return {
    ok: true,
    transferUuid: row.id,
    status: "burned",
    purged: storageDeleted || row.storage_purged_at !== null,
    storagePurgedAt: purgedAt ? purgedAt.toISOString() : null,
  };
}
