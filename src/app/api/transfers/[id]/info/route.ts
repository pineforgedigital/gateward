import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface InfoRow {
  id: string;
  organization_id: string | null;
  burn_after_view: boolean;
  max_downloads: number | null;
  download_count: number;
  available_at: Date | null;
  watermark_preview: boolean;
  require_attestation: boolean;
  required_attestation_count: number;
  attestation_count: number;
  delivery_mode: "magic_link" | "split_key_email";
  pin_salt: Buffer | null;
  pin_required: boolean;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.transferInfo);
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);

  // Bot-proof read-only availability check: never fetches ciphertext or alters burn counters.
  const res = await query<InfoRow>(
    `SELECT
       t.id,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id) AS organization_id,
       t.burn_after_view,
       t.max_downloads,
       t.download_count,
       t.available_at,
       t.watermark_preview,
       t.require_attestation,
       t.required_attestation_count,
       (
         SELECT COUNT(*)::int
         FROM transfer_attestations tat
         WHERE tat.transfer_id = t.id
       ) AS attestation_count,
       t.delivery_mode,
       t.pin_salt,
       (t.pin_verifier_hash IS NOT NULL AND t.pin_salt IS NOT NULL) AS pin_required
     FROM transfers t
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
       AND t.direction = 'outbound_link'
       AND t.status = 'active'
       AND t.expires_at > NOW()
     LIMIT 1`,
    [id],
  );

  const row = res.rows[0];
  if (
    !row ||
    (customOrgId && row.organization_id !== customOrgId) ||
    (row.max_downloads !== null && row.download_count >= row.max_downloads)
  ) {
    return unavailableResponse();
  }

  const embargoed =
    row.available_at !== null && row.available_at.getTime() > Date.now();
  const downloadsRemaining =
    row.max_downloads !== null
      ? Math.max(0, row.max_downloads - row.download_count)
      : null;

  return jsonNoStore({
    available: true,
    transfer_uuid: row.id,
    burn_after_view: row.burn_after_view,
    max_downloads: row.max_downloads,
    downloads_remaining: downloadsRemaining,
    embargoed,
    available_at: row.available_at ? row.available_at.toISOString() : null,
    watermark_preview: row.watermark_preview,
    require_attestation: row.require_attestation,
    required_attestation_count: row.required_attestation_count,
    attestation_count: row.attestation_count,
    delivery_mode: row.delivery_mode,
    pin_required: row.pin_required,
    pin_salt: row.pin_salt ? encodeBase64Url(new Uint8Array(row.pin_salt)) : null,
  });
}
