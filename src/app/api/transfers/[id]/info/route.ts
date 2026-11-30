import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface InfoRow {
  id: string;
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

  // Bot-proof read-only availability check: never fetches ciphertext or alters burn counters.
  const res = await query<InfoRow>(
    `SELECT
       id,
       burn_after_view,
       max_downloads,
       download_count,
       available_at,
       watermark_preview,
       require_attestation,
       required_attestation_count,
       (
         SELECT COUNT(*)::int
         FROM transfer_attestations tat
         WHERE tat.transfer_id = transfers.id
       ) AS attestation_count,
       delivery_mode,
       pin_salt,
       (pin_verifier_hash IS NOT NULL AND pin_salt IS NOT NULL) AS pin_required
     FROM transfers
     WHERE id = $1
       AND direction = 'outbound_link'
       AND status = 'active'
       AND expires_at > NOW()
     LIMIT 1`,
    [id],
  );

  const row = res.rows[0];
  if (
    !row ||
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
