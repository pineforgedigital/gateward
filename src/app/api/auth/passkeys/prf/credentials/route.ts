import { randomBytes } from "node:crypto";
import { getCurrentSession } from "@/lib/auth/session";
import { getWebAuthnConfig } from "@/lib/auth/webauthn";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface PrfPasskeyRow {
  id: string;
  label: string | null;
  transports: string[] | null;
  prf_salt: Buffer;
  prf_wrapped_vault_key: Buffer;
  prf_enrolled_at: Date | null;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const rows = await query<PrfPasskeyRow>(
    `SELECT id, label, transports, prf_salt, prf_wrapped_vault_key, prf_enrolled_at
     FROM passkeys
     WHERE user_id = $1
       AND prf_salt IS NOT NULL
       AND prf_wrapped_vault_key IS NOT NULL
     ORDER BY prf_enrolled_at DESC NULLS LAST, created_at DESC`,
    [session.user.id],
  );

  const challenge = encodeBase64Url(new Uint8Array(randomBytes(32)));
  const config = getWebAuthnConfig();

  return jsonNoStore({
    challenge,
    rp_id: config.rpID,
    credentials: rows.rows.map((row) => ({
      id: row.id,
      label: row.label,
      transports: row.transports,
      prf_salt: encodeBase64Url(new Uint8Array(row.prf_salt)),
      prf_wrapped_vault_key: encodeBase64Url(
        new Uint8Array(row.prf_wrapped_vault_key),
      ),
    })),
  });
}
