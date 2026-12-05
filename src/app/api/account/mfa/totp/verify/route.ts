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

type VerifyEnrollmentOutcome =
  | {
      kind: "ok";
      enabledAt: string;
      backupCodes: string[];
      revokedApiKeys: number;
    }
  | { kind: "no_pending" }
  | { kind: "already_enabled" }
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
      { error: parsed.error.issues[0]?.message ?? "Invalid 6-digit code." },
      400,
    );
  }

  const outcome = await withTransaction<VerifyEnrollmentOutcome>(
    async (client) => {
      const rowRes = await client.query<{
        secret_ciphertext: Buffer;
        enabled_at: Date | null;
      }>(
        `SELECT secret_ciphertext, enabled_at
         FROM user_totp_mfa
         WHERE user_id = $1
         FOR UPDATE`,
        [session.user.id],
      );
      const row = rowRes.rows[0];
      if (!row) {
        return { kind: "no_pending" };
      }
      if (row.enabled_at) {
        return { kind: "already_enabled" };
      }

      const secretBase32 = await decryptTotpSecret(
        session.user.id,
        new Uint8Array(row.secret_ciphertext),
      );
      const result = verifyTotpCode({
        secretBase32,
        code: parsed.data.code,
      });
      if (!result.valid) {
        return { kind: "invalid" };
      }

      const updateRes = await client.query<{ enabled_at: Date }>(
        `UPDATE user_totp_mfa
         SET enabled_at = NOW(),
             last_used_step = $2,
             updated_at = NOW()
         WHERE user_id = $1
         RETURNING enabled_at`,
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

      const revokeRes = await client.query(
        `UPDATE api_keys
         SET revoked_at = NOW()
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [session.user.id],
      );

      return {
        kind: "ok",
        enabledAt: (updateRes.rows[0]?.enabled_at ?? new Date()).toISOString(),
        backupCodes,
        revokedApiKeys: revokeRes.rowCount ?? 0,
      };
    },
  );

  if (outcome.kind === "no_pending") {
    return jsonNoStore(
      { error: "Start authenticator setup first to generate a QR code." },
      400,
    );
  }
  if (outcome.kind === "already_enabled") {
    return jsonNoStore(
      { error: "Authenticator app MFA is already enabled." },
      409,
    );
  }
  if (outcome.kind === "invalid") {
    return jsonNoStore(
      {
        error:
          "That 6-digit code did not match. Check your device clock and try the latest code.",
      },
      401,
    );
  }

  return jsonNoStore({
    enabled: true,
    enabled_at: outcome.enabledAt,
    backup_codes: outcome.backupCodes,
    remaining_backup_codes: outcome.backupCodes.length,
    revoked_api_keys: outcome.revokedApiKeys,
  });
}
