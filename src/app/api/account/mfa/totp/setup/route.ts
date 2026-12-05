import { getCurrentSession } from "@/lib/auth/session";
import {
  buildTotpOtpAuthUri,
  encryptTotpSecret,
  generateTotpSecret,
  TOTP_ISSUER,
} from "@/lib/auth/totp";
import { query } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.mfaManage,
  );
  if (limited) return limited;

  const existing = await query<{ enabled_at: Date | null }>(
    `SELECT enabled_at
     FROM user_totp_mfa
     WHERE user_id = $1
     LIMIT 1`,
    [session.user.id],
  );
  if (existing.rows[0]?.enabled_at) {
    return jsonNoStore(
      { error: "Authenticator app MFA is already enabled on this account." },
      409,
    );
  }

  const secret = generateTotpSecret();
  const ciphertext = await encryptTotpSecret(session.user.id, secret);

  await query(
    `INSERT INTO user_totp_mfa (user_id, secret_ciphertext, enabled_at, last_used_step, updated_at)
     VALUES ($1, $2, NULL, NULL, NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET
       secret_ciphertext = EXCLUDED.secret_ciphertext,
       enabled_at = NULL,
       last_used_step = NULL,
       updated_at = NOW()`,
    [session.user.id, Buffer.from(ciphertext)],
  );

  const otpauthUri = buildTotpOtpAuthUri({
    accountName: session.user.email,
    secret,
    issuer: TOTP_ISSUER,
  });

  return jsonNoStore({
    secret,
    otpauth_uri: otpauthUri,
    issuer: TOTP_ISSUER,
    account_name: session.user.email,
  });
}
