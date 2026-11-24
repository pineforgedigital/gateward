import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface InfoRow {
  id: string;
  burn_after_view: boolean;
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
       delivery_mode,
       pin_salt,
       (pin_verifier_hash IS NOT NULL AND pin_salt IS NOT NULL) AS pin_required
     FROM transfers
     WHERE id = $1
       AND status = 'active'
       AND expires_at > NOW()
     LIMIT 1`,
    [id],
  );

  const row = res.rows[0];
  if (!row) {
    return unavailableResponse();
  }

  return jsonNoStore({
    available: true,
    transfer_uuid: row.id,
    burn_after_view: row.burn_after_view,
    delivery_mode: row.delivery_mode,
    pin_required: row.pin_required,
    pin_salt: row.pin_salt ? encodeBase64Url(new Uint8Array(row.pin_salt)) : null,
  });
}
