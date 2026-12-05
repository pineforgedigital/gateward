import { getCurrentSession } from "@/lib/auth/session";
import {
  decryptTotpSecret,
  generateTotpBackupCodes,
  hashTotpBackupCode,
  normalizeTotpBackupCode,
  totpVerifyEnrollmentSchema,
  verifyTotpCode,
} from "@/lib/auth/totp";
import { withTransaction } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

type RegenerateOutcome =
  | { kind: "ok"; backupCodes: string[] }
  | { kind: "not_enabled" }
  | { kind: "replayed" }
  | { kind: "invalid" };

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.mfaManage,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = totpVerifyEnrollmentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Enter your 6-digit code." },
      400,
    );
  }

  const outcome = await withTransaction<RegenerateOutcome>(async (client) => {
    const rowRes = await client.query<{
      secret_ciphertext: Buffer;
      enabled_at: Date | null;
      last_used_step: string | null;
    }>(
      `SELECT secret_ciphertext, enabled_at, last_used_step
       FROM user_totp_mfa
       WHERE user_id = $1
       FOR UPDATE`,
      [session.user.id],
    );
    const row = rowRes.rows[0];
    if (!row || !row.enabled_at) {
      return { kind: "not_enabled" };
    }

    const secretBase32 = await decryptTotpSecret(
      session.user.id,
      new Uint8Array(row.secret_ciphertext),
    );
    const lastUsedStep =
      row.last_used_step !== null ? Number(row.last_used_step) : null;

    const result = verifyTotpCode({
      secretBase32,
      code: parsed.data.code,
      lastUsedStep,
    });
    if (!result.valid) {
      return { kind: result.reason === "replayed" ? "replayed" : "invalid" };
    }

    await client.query(
      `UPDATE user_totp_mfa
       SET last_used_step = $2,
           updated_at = NOW()
       WHERE user_id = $1`,
      [session.user.id, result.matchedStep],
    );

    const backupCodes = generateTotpBackupCodes();
    const codeHashes = backupCodes.map((code) =>
      hashTotpBackupCode(session.user.id, normalizeTotpBackupCode(code)!),
    );

    await client.query(
      `DELETE FROM user_totp_backup_codes WHERE user_id = $1`,
      [session.user.id],
    );
    await client.query(
      `INSERT INTO user_totp_backup_codes (user_id, code_hash)
       SELECT $1, unnest($2::text[])`,
      [session.user.id, codeHashes],
    );

    return { kind: "ok", backupCodes };
  });

  if (outcome.kind === "not_enabled") {
    return jsonNoStore(
      { error: "Authenticator app MFA is not enabled on this account." },
      400,
    );
  }
  if (outcome.kind === "replayed") {
    return jsonNoStore(
      {
        error:
          "That 6-digit code was already used. Wait for the next code in your authenticator app.",
      },
      401,
    );
  }
  if (outcome.kind === "invalid") {
    return jsonNoStore(
      { error: "Invalid 6-digit authenticator code." },
      401,
    );
  }

  return jsonNoStore({
    backup_codes: outcome.backupCodes,
    remaining_backup_codes: outcome.backupCodes.length,
  });
}
