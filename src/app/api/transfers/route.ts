import { resolveAuthContext } from "@/lib/auth/context";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { getPlanLimits, normalizePlanTier } from "@/lib/entitlements/plans";
import { loadEffectiveTransferPolicyForUser } from "@/lib/orgs/policies";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  computeLiveTransferStatus,
  matchesStatusFilter,
  transferListQuerySchema,
} from "@/lib/transfers/status";

export const dynamic = "force-dynamic";

interface TransferListRow {
  id: string;
  sender_id: string | null;
  recipient_id: string | null;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  delivery_mode: "magic_link" | "split_key_email";
  resolved_org_id: string | null;
  matter_id: string | null;
  email_sent_at: Date | null;
  encrypted_sender_label: Buffer | null;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  max_downloads: number | null;
  download_count: number;
  available_at: Date | null;
  status: string;
  expires_at: Date;
  storage_purged_at: Date | null;
  created_at: Date;
  ack_ephemeral_public_key: Buffer | null;
  ack_encrypted_ack: Buffer | null;
  ack_created_at: Date | null;
  require_attestation: boolean;
  required_attestation_count: number;
  att_count: number;
  att_sha256_hex: string | null;
  att_signer_label: string | null;
  att_attested_at: Date | null;
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const url = new URL(request.url);
  const parsedQuery = transferListQuerySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });

  if (!parsedQuery.success) {
    return jsonNoStore({ error: "Invalid transfer list query parameters." }, 400);
  }

  const { status: filterStatus, limit } = parsedQuery.data;

  const result = await query<TransferListRow>(
    `SELECT
       t.id,
       t.sender_id,
       t.recipient_id,
       t.direction,
       t.delivery_mode,
       COALESCE(t.organization_id, d_scope.organization_id, m_scope.organization_id, b_scope.organization_id) AS resolved_org_id,
       t.matter_id,
       t.email_sent_at,
       t.encrypted_sender_label,
       t.chunk_count,
       t.total_size_bytes,
       t.burn_after_view,
       t.max_downloads,
       t.download_count,
       t.available_at,
       t.status,
       t.expires_at,
       t.storage_purged_at,
       t.created_at,
       ta.ephemeral_public_key AS ack_ephemeral_public_key,
       ta.encrypted_ack AS ack_encrypted_ack,
       ta.created_at AS ack_created_at,
       t.require_attestation,
       t.required_attestation_count,
       COALESCE(tat.att_count, 0)::int AS att_count,
       tat.payload_sha256_hex AS att_sha256_hex,
       tat.signer_label AS att_signer_label,
       tat.attested_at AS att_attested_at
     FROM transfers t
     LEFT JOIN dropboxes d_scope ON d_scope.id = t.dropbox_id
     LEFT JOIN matters m_scope ON m_scope.id = t.matter_id
     LEFT JOIN dispatch_batches b_scope ON b_scope.id = t.batch_id
     LEFT JOIN transfer_acknowledgements ta ON ta.transfer_id = t.id
     LEFT JOIN LATERAL (
       SELECT
         latest.payload_sha256_hex,
         latest.signer_label,
         latest.attested_at,
         stats.att_count
       FROM (
         SELECT COUNT(*)::int AS att_count
         FROM transfer_attestations ta_cnt
         WHERE ta_cnt.transfer_id = t.id
       ) stats
       LEFT JOIN LATERAL (
         SELECT ta_row.payload_sha256_hex, ta_row.signer_label, ta_row.attested_at
         FROM transfer_attestations ta_row
         WHERE ta_row.transfer_id = t.id
         ORDER BY ta_row.attestation_step DESC
         LIMIT 1
       ) latest ON TRUE
     ) tat ON TRUE
     WHERE (
         t.sender_id = $1
         OR (
           t.recipient_id = $1
           AND (
             COALESCE(t.organization_id, d_scope.organization_id) IS NULL
             OR EXISTS (
               SELECT 1
               FROM organization_members om_rec
               WHERE om_rec.organization_id = COALESCE(t.organization_id, d_scope.organization_id)
                 AND om_rec.user_id = $1
                 AND om_rec.status = 'active'
             )
           )
         )
       )
       AND (
         $2::uuid IS NULL
         OR (
           t.direction <> 'contact_drop'
           AND COALESCE(t.organization_id, d_scope.organization_id, m_scope.organization_id, b_scope.organization_id, t.storage_org_id) = $2
         )
       )
     ORDER BY t.created_at DESC
     LIMIT 200`,
    [session.user.id, session.apiKeyOrganizationId],
  );

  const now = new Date();
  const effectivePolicy = await loadEffectiveTransferPolicyForUser(
    session.user.id,
    session.apiKeyOrganizationId,
  );
  const planMaxTtlSeconds = getPlanLimits(
    normalizePlanTier(session.user.planTier),
  ).maxTtlSeconds;
  const effectiveMaxTtlSeconds = Math.min(
    planMaxTtlSeconds,
    effectivePolicy.maxTtlSeconds ?? planMaxTtlSeconds,
  );

  const transfers = result.rows
    .map((row) => {
      const liveStatus = computeLiveTransferStatus(
        {
          status: row.status,
          downloadCount: row.download_count,
          expiresAt: row.expires_at,
        },
        now,
      );

      const isLabelOwner =
        row.sender_id === session.user.id ||
        (row.sender_id === null && row.recipient_id === session.user.id);
      const isAckOwner =
        row.sender_id === session.user.id &&
        row.ack_ephemeral_public_key !== null &&
        row.ack_encrypted_ack !== null &&
        row.ack_created_at !== null;

      return {
        id: row.id,
        direction: row.direction,
        delivery_mode: row.delivery_mode,
        organization_id: row.resolved_org_id,
        matter_id: row.matter_id,
        effective_max_ttl_seconds: effectiveMaxTtlSeconds,
        email_sent_at: row.email_sent_at
          ? row.email_sent_at.toISOString()
          : null,
        encrypted_sender_label:
          isLabelOwner && row.encrypted_sender_label
            ? encodeBase64Url(new Uint8Array(row.encrypted_sender_label))
            : null,
        can_edit_label: isLabelOwner,
        chunk_count: row.chunk_count,
        total_size_bytes: Number(row.total_size_bytes),
        burn_after_view: row.burn_after_view,
        max_downloads: row.max_downloads,
        download_count: row.download_count,
        available_at: row.available_at ? row.available_at.toISOString() : null,
        status: row.status,
        live_status: liveStatus,
        expires_at: row.expires_at.toISOString(),
        storage_purged_at: row.storage_purged_at
          ? row.storage_purged_at.toISOString()
          : null,
        created_at: row.created_at.toISOString(),
        acknowledgement: isAckOwner
          ? {
              ephemeral_public_key: encodeBase64Url(
                new Uint8Array(row.ack_ephemeral_public_key!),
              ),
              encrypted_ack: encodeBase64Url(
                new Uint8Array(row.ack_encrypted_ack!),
              ),
              created_at: row.ack_created_at!.toISOString(),
            }
          : null,
        require_attestation: row.require_attestation,
        required_attestation_count: row.required_attestation_count,
        attestation_count: row.att_count,
        attestation:
          row.att_sha256_hex && row.att_attested_at
            ? {
                payload_sha256_hex: row.att_sha256_hex,
                signer_label: row.att_signer_label,
                attested_at: row.att_attested_at.toISOString(),
              }
            : null,
      };
    })
    .filter((item) => matchesStatusFilter(item.live_status, filterStatus))
    .slice(0, limit);

  return jsonNoStore({ transfers });
}
