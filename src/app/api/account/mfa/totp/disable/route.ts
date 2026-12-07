import { getCurrentSession } from "@/lib/auth/session";
import {
  decryptTotpSecret,
  hashTotpBackupCode,
  normalizeTotpBackupCode,
  totpVerifyEnrollmentSchema,
  verifyTotpBackupCodeHash,
  verifyTotpCode,
} from "@/lib/auth/totp";
import { withTransaction } from "@/lib/db";
import { assertCanDisableMfaFactor } from "@/lib/orgs/mfa-enforcement";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

type DisableOutcome =
  | { kind: "ok"; revokedApiKeys: number }
  | { kind: "not_enabled" }
  | { kind: "replayed" }
  | { kind: "policy_locked"; response: Response }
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
      {
        error:
          parsed.error.issues[0]?.message ??
          "Enter a valid 6-digit authenticator code or backup code.",
      },
      400,
    );
  }

  const outcome = await withTransaction<DisableOutcome>(async (client) => {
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

    const totpCheck = verifyTotpCode({
      secretBase32,
      code: parsed.data.code,
      lastUsedStep,
    });

    let verified = totpCheck.valid;
    if (!totpCheck.valid && totpCheck.reason === "replayed") {
      return { kind: "replayed" };
    }

    if (!verified) {
      const normalizedBackup = normalizeTotpBackupCode(parsed.data.code);
      if (normalizedBackup) {
        const candidateHash = hashTotpBackupCode(
          session.user.id,
          normalizedBackup,
        );
        const codesRes = await client.query<{ id: string; code_hash: string }>(
          `SELECT id, code_hash
           FROM user_totp_backup_codes
           WHERE user_id = $1 AND used_at IS NULL
           FOR UPDATE`,
          [session.user.id],
        );
        const matched = codesRes.rows.find((c) =>
          verifyTotpBackupCodeHash(c.code_hash, candidateHash),
        );
        if (matched) {
          verified = true;
        }
      }
    }

    if (!verified) {
      return { kind: "invalid" };
    }

    const lockResponse = await assertCanDisableMfaFactor(
      session.user.id,
      "totp",
      client,
    );
    if (lockResponse) {
      return { kind: "policy_locked", response: lockResponse };
    }

    await client.query(`DELETE FROM user_totp_backup_codes WHERE user_id = $1`, [
      session.user.id,
    ]);
    await client.query(`DELETE FROM mfa_login_challenges WHERE user_id = $1`, [
      session.user.id,
    ]);
    await client.query(`DELETE FROM user_totp_mfa WHERE user_id = $1`, [
      session.user.id,
    ]);

    const revokeRes = await client.query(
      `UPDATE api_keys
       SET revoked_at = NOW()
       WHERE user_id = $1
         AND revoked_at IS NULL`,
      [session.user.id],
    );

    return {
      kind: "ok",
      revokedApiKeys: revokeRes.rowCount ?? 0,
    };
  });

  if (outcome.kind === "not_enabled") {
    return jsonNoStore(
      { error: "Authenticator app MFA is not enabled on this account." },
      400,
    );
  }
  if (outcome.kind === "policy_locked") {
    return outcome.response;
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
      { error: "Invalid authenticator or backup code." },
      401,
    );
  }

  return jsonNoStore({
    enabled: false,
    revoked_api_keys: outcome.revokedApiKeys,
  });
}
