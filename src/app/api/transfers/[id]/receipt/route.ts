import {
  assertTransferApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query } from "@/lib/db";
import { signTransferReceipt } from "@/lib/receipts/ed25519";
import { RECEIPT_VERSION } from "@/lib/receipts/verify";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface ReceiptTransferRow {
  id: string;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  resolved_org_id: string | null;
  status: "pending" | "active" | "expired" | "burned";
  chunk_count: number;
  created_at: Date;
  expires_at: Date;
  storage_purged_at: Date | null;
  remaining_envelopes: number;
}

interface ReceiptAuditRow {
  event_type: string;
  event_hash: string;
  created_at: Date;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  const transferRes = await query<ReceiptTransferRow>(
    `SELECT
       t.id,
       t.direction,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) AS resolved_org_id,
       t.status,
       t.chunk_count,
       t.created_at,
       t.expires_at,
       t.storage_purged_at,
       (
         SELECT COUNT(*)::int
         FROM transfer_key_envelopes e
         WHERE e.transfer_id = t.id
       ) AS remaining_envelopes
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
           )
         )
         OR (t.dropbox_id IS NULL AND t.organization_id IS NULL AND t.recipient_id = $2)
       )
     LIMIT 1`,
    [id, session.user.id],
  );

  const row = transferRes.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Transfer not found." }, 404);
  }
  const scopeDenied = assertTransferApiKeyOrgAccess(session, {
    direction: row.direction,
    resolvedOrgId: row.resolved_org_id,
  });
  if (scopeDenied) return scopeDenied;

  const auditRes = await query<ReceiptAuditRow>(
    `SELECT event_type, event_hash, created_at
     FROM audit_events
     WHERE transfer_id = $1
     ORDER BY seq ASC`,
    [row.id],
  );

  const revealedEvent = auditRes.rows.find((ev) => ev.event_type === "revealed");
  const burnedEvent = auditRes.rows.find(
    (ev) => ev.event_type === "burned_manual" || ev.event_type === "burned_auto",
  );
  const liveStatus =
    row.status === "active" && row.expires_at.getTime() <= Date.now()
      ? "expired"
      : row.status;

  const envelope = await signTransferReceipt({
    version: RECEIPT_VERSION,
    transfer_id: row.id,
    direction: row.direction,
    status: liveStatus,
    created_at: row.created_at.toISOString(),
    revealed_at: revealedEvent ? revealedEvent.created_at.toISOString() : null,
    burned_at: burnedEvent ? burnedEvent.created_at.toISOString() : null,
    storage_purged_at: row.storage_purged_at
      ? row.storage_purged_at.toISOString()
      : null,
    chunk_count: row.chunk_count,
    envelopes_purged:
      row.storage_purged_at !== null && row.remaining_envelopes === 0,
    audit_event_hashes: auditRes.rows.map((ev) => ev.event_hash),
    issued_at: new Date().toISOString(),
  });

  return jsonNoStore(envelope);
}
