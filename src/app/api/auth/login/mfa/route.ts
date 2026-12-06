import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import {
  decryptTotpSecret,
  hashTotpBackupCode,
  MFA_CHALLENGE_MAX_ATTEMPTS,
  mfaLoginVerifySchema,
  normalizeTotpBackupCode,
  verifyTotpBackupCodeHash,
  verifyTotpCode,
} from "@/lib/auth/totp";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ChallengeRow {
  id: string;
  user_id: string;
  attempts: number;
  expires_at: Date;
  consumed_at: Date | null;
}

interface UserRow {
  id: string;
  email: string;
  public_key: Buffer;
  encrypted_private_key: Buffer;
  suspended_at: Date | null;
  created_at: Date;
}

interface TotpRow {
  secret_ciphertext: Buffer;
  enabled_at: Date | null;
  last_used_step: string | null;
}

interface BackupCodeRow {
  id: string;
  code_hash: string;
}

type VerifyOutcome =
  | {
      kind: "ok";
      user: UserRow;
      backupCodeUsed: boolean;
      remainingBackupCodes: number;
    }
  | { kind: "expired" }
  | { kind: "suspended" }
  | { kind: "replayed"; userId: string; attemptsRemaining: number }
  | { kind: "invalid"; userId: string; attemptsRemaining: number };

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }

  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.mfaChallengeVerifyIp,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = mfaLoginVerifySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid verification code." },
      400,
    );
  }

  const tokenHash = hashOpaqueToken(parsed.data.mfa_challenge_token);
  const rawCode = parsed.data.code;

  const outcome = await withTransaction<VerifyOutcome>(async (client) => {
    const challengeRes = await client.query<ChallengeRow>(
      `SELECT id, user_id, attempts, expires_at, consumed_at
       FROM mfa_login_challenges
       WHERE token_hash = $1
       FOR UPDATE`,
      [tokenHash],
    );
    const challenge = challengeRes.rows[0];
    if (
      !challenge ||
      challenge.consumed_at !== null ||
      challenge.expires_at.getTime() <= Date.now() ||
      challenge.attempts >= MFA_CHALLENGE_MAX_ATTEMPTS
    ) {
      return { kind: "expired" };
    }

    const userRes = await client.query<UserRow>(
      `SELECT id, email, public_key, encrypted_private_key, suspended_at, created_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [challenge.user_id],
    );
    const user = userRes.rows[0];
    if (!user) {
      return { kind: "expired" };
    }
    if (Boolean(user.suspended_at)) {
      await client.query(
        `UPDATE mfa_login_challenges SET consumed_at = NOW() WHERE id = $1`,
        [challenge.id],
      );
      return { kind: "suspended" };
    }

    const totpRes = await client.query<TotpRow>(
      `SELECT secret_ciphertext, enabled_at, last_used_step
       FROM user_totp_mfa
       WHERE user_id = $1
       FOR UPDATE`,
      [user.id],
    );
    const totp = totpRes.rows[0];
    if (!totp || !totp.enabled_at) {
      return { kind: "expired" };
    }

    const secretBase32 = await decryptTotpSecret(
      user.id,
      new Uint8Array(totp.secret_ciphertext),
    );
    const lastUsedStep =
      totp.last_used_step !== null ? Number(totp.last_used_step) : null;

    const totpResult = verifyTotpCode({
      secretBase32,
      code: rawCode,
      lastUsedStep,
    });

    if (totpResult.valid) {
      await client.query(
        `UPDATE user_totp_mfa
         SET last_used_step = $2,
             updated_at = NOW()
         WHERE user_id = $1`,
        [user.id, totpResult.matchedStep],
      );
      await client.query(
        `UPDATE mfa_login_challenges
         SET consumed_at = NOW()
         WHERE id = $1`,
        [challenge.id],
      );
      const countRes = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM user_totp_backup_codes
         WHERE user_id = $1 AND used_at IS NULL`,
        [user.id],
      );
      return {
        kind: "ok",
        user,
        backupCodeUsed: false,
        remainingBackupCodes: Number(countRes.rows[0]?.count ?? 0),
      };
    }

    if (totpResult.reason === "replayed") {
      const nextAttempts = challenge.attempts + 1;
      await client.query(
        `UPDATE mfa_login_challenges
         SET attempts = $2,
             consumed_at = CASE WHEN $2 >= $3 THEN NOW() ELSE consumed_at END
         WHERE id = $1`,
        [challenge.id, nextAttempts, MFA_CHALLENGE_MAX_ATTEMPTS],
      );
      return {
        kind: "replayed",
        userId: user.id,
        attemptsRemaining: Math.max(0, MFA_CHALLENGE_MAX_ATTEMPTS - nextAttempts),
      };
    }

    // Fallback: check single-use recovery backup codes
    const normalizedBackup = normalizeTotpBackupCode(rawCode);
    if (normalizedBackup) {
      const candidateHash = hashTotpBackupCode(user.id, normalizedBackup);
      const codesRes = await client.query<BackupCodeRow>(
        `SELECT id, code_hash
         FROM user_totp_backup_codes
         WHERE user_id = $1 AND used_at IS NULL
         FOR UPDATE`,
        [user.id],
      );
      const matched = codesRes.rows.find((row) =>
        verifyTotpBackupCodeHash(row.code_hash, candidateHash),
      );
      if (matched) {
        const consumedRes = await client.query(
          `UPDATE user_totp_backup_codes
           SET used_at = NOW()
           WHERE id = $1 AND used_at IS NULL`,
          [matched.id],
        );
        if ((consumedRes.rowCount ?? 0) === 1) {
          await client.query(
            `UPDATE mfa_login_challenges
             SET consumed_at = NOW()
             WHERE id = $1`,
            [challenge.id],
          );
          return {
            kind: "ok",
            user,
            backupCodeUsed: true,
            remainingBackupCodes: Math.max(0, codesRes.rows.length - 1),
          };
        }
      }
    }

    const nextAttempts = challenge.attempts + 1;
    await client.query(
      `UPDATE mfa_login_challenges
       SET attempts = $2,
           consumed_at = CASE WHEN $2 >= $3 THEN NOW() ELSE consumed_at END
       WHERE id = $1`,
      [challenge.id, nextAttempts, MFA_CHALLENGE_MAX_ATTEMPTS],
    );
    return {
      kind: "invalid",
      userId: user.id,
      attemptsRemaining: Math.max(0, MFA_CHALLENGE_MAX_ATTEMPTS - nextAttempts),
    };
  });

  if (outcome.kind === "expired") {
    return jsonNoStore(
      {
        error:
          "Your two-factor verification session expired. Please sign in again.",
      },
      401,
    );
  }
  if (outcome.kind === "suspended") {
    return jsonNoStore({ error: "This account has been suspended." }, 403);
  }
  if (outcome.kind === "replayed") {
    void emitSentinelSignal({
      signalType: "auth.mfa_failed",
      severity: "medium",
      routeKey: "POST /api/auth/login/mfa",
      statusCode: 401,
      ruleKey: "auth.mfa_bruteforce",
      ipHash: clientIpHash,
      actor: { userId: outcome.userId },
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { outcome: "replayed" },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error:
          "That 6-digit code was already used. Wait for the next code in your authenticator app and try again.",
        attempts_remaining: outcome.attemptsRemaining,
      },
      401,
    );
  }
  if (outcome.kind === "invalid") {
    void emitSentinelSignal({
      signalType: "auth.mfa_failed",
      severity: "medium",
      routeKey: "POST /api/auth/login/mfa",
      statusCode: 401,
      ruleKey: "auth.mfa_bruteforce",
      ipHash: clientIpHash,
      actor: { userId: outcome.userId },
      targetType: "ip_hash",
      targetId: clientIpHash,
      metadata: { outcome: "invalid" },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error:
          outcome.attemptsRemaining > 0
            ? "Invalid authenticator or backup code."
            : "Too many failed verification attempts. Please sign in again.",
        attempts_remaining: outcome.attemptsRemaining,
      },
      401,
    );
  }

  const session = await createSession(outcome.user.id, request);
  const response = jsonNoStore({
    user: {
      id: outcome.user.id,
      email: outcome.user.email,
      publicKeyBase64Url: encodeBase64Url(new Uint8Array(outcome.user.public_key)),
      createdAt: outcome.user.created_at.toISOString(),
    },
    public_key: encodeBase64Url(new Uint8Array(outcome.user.public_key)),
    encrypted_private_key: encodeBase64Url(
      new Uint8Array(outcome.user.encrypted_private_key),
    ),
    backup_code_used: outcome.backupCodeUsed,
    remaining_backup_codes: outcome.remainingBackupCodes,
  });
  setSessionCookie(response, session.token, session.expiresAt);
  return response;
}
