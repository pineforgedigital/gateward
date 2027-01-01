import { z } from "zod";
import { hashAuthVerifier } from "@/lib/auth/password";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import {
  authVerifierSchema,
  kdfSaltSchema,
  wrappedPrivateKeySchema,
  x25519PublicKeySchema,
} from "@/lib/auth/validation";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  resolveTightenedRateLimit,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const completePasswordResetSchema = z.object({
  token: z.string().trim().min(16).max(256),
  kdf_salt: kdfSaltSchema,
  auth_verifier: authVerifierSchema,
  public_key: x25519PublicKeySchema,
  encrypted_private_key: wrappedPrivateKeySchema,
  recovery_encrypted_private_key: wrappedPrivateKeySchema,
});

export async function POST(request: Request): Promise<Response> {
  const ipHash = hashClientIp(request);
  const tightenedHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: ipHash,
    actions: ["rate_limit_tighten"],
  });
  const limited = await enforceIpRateLimit(
    request,
    resolveTightenedRateLimit(RATE_LIMITS.passwordResetComplete, tightenedHit),
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/password-reset/complete",
      statusCode: 429,
      ruleKey: "auth.mfa_bruteforce",
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
    }).catch(() => undefined);
    return limited;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = completePasswordResetSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid password reset completion payload.",
      },
      400,
    );
  }

  const {
    token,
    kdf_salt,
    auth_verifier,
    public_key,
    encrypted_private_key,
    recovery_encrypted_private_key,
  } = parsed.data;

  const tokenHash = hashOpaqueToken(token);
  const newVerifierHash = await hashAuthVerifier(auth_verifier);
  const saltBuf = Buffer.from(decodeBase64Url(kdf_salt));
  const pubBuf = Buffer.from(decodeBase64Url(public_key));
  const encPrivBuf = Buffer.from(decodeBase64Url(encrypted_private_key));
  const recPrivBuf = Buffer.from(decodeBase64Url(recovery_encrypted_private_key));

  const outcome = await withTransaction(async (client) => {
    const tokenRes = await client.query<{ id: string; user_id: string }>(
      `UPDATE password_reset_tokens
       SET consumed_at = NOW()
       WHERE token_hash = $1
         AND consumed_at IS NULL
         AND expires_at > NOW()
       RETURNING id, user_id`,
      [tokenHash],
    );
    const resetToken = tokenRes.rows[0];
    if (!resetToken) {
      return {
        ok: false as const,
        status: 400,
        error: "Password reset link is invalid, expired, or has already been used.",
      };
    }

    const userId = resetToken.user_id;
    const lockedUserRes = await client.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    const lockedUser = lockedUserRes.rows[0];
    if (!lockedUser || isOperatorEmail(lockedUser.email)) {
      return {
        ok: false as const,
        status: 403,
        error: "Email password reset is disabled for operator accounts.",
        code: "OPERATOR_RESET_FORBIDDEN",
      };
    }

    const existingKeysRes = await client.query<{
      version: number;
      status: string;
    }>(
      `SELECT version, status
       FROM user_keys
       WHERE user_id = $1
       ORDER BY version DESC
       FOR UPDATE`,
      [userId],
    );
    const maxVersion = existingKeysRes.rows[0]?.version ?? 0;
    const previousVersion =
      existingKeysRes.rows.find((r) => r.status === "active")?.version ??
      maxVersion;
    const nextVersion = maxVersion + 1;

    await client.query(
      `UPDATE user_keys
       SET status = 'retired',
           rotated_at = COALESCE(rotated_at, NOW())
       WHERE user_id = $1
         AND status IN ('active', 'decrypt_only')`,
      [userId],
    );

    const insertedKeyRes = await client.query<{ id: string; version: number }>(
      `INSERT INTO user_keys (
         user_id,
         version,
         public_key,
         encrypted_private_key,
         recovery_encrypted_private_key,
         status
       )
       VALUES ($1, $2, $3, $4, $5, 'active')
       RETURNING id, version`,
      [userId, nextVersion, pubBuf, encPrivBuf, recPrivBuf],
    );
    const insertedKey = insertedKeyRes.rows[0]!;

    await client.query(
      `UPDATE users
       SET password_verifier_hash = $2,
           kdf_salt = $3,
           public_key = $4,
           encrypted_private_key = $5,
           recovery_encrypted_private_key = $6,
           email_verified_at = COALESCE(email_verified_at, NOW()),
           emergency_kit_saved_at = NOW(),
           recovery_key_rotated_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [userId, newVerifierHash, saltBuf, pubBuf, encPrivBuf, recPrivBuf],
    );

    // Clear encrypted sender labels & KEK-encrypted personal matter titles encrypted under
    // the forgotten old password KEK so subsequent password rotations stay strictly synchronized.
    await client.query(
      `UPDATE transfers
       SET encrypted_sender_label = NULL
       WHERE (
         sender_id = $1
         OR (sender_id IS NULL AND recipient_id = $1)
       )
         AND encrypted_sender_label IS NOT NULL`,
      [userId],
    );

    await client.query(
      `UPDATE matters
       SET encrypted_matter_meta = $2,
           status = CASE WHEN status = 'active' THEN 'closed' ELSE status END,
           updated_at = NOW()
       WHERE creator_user_id = $1
         AND organization_id IS NULL
         AND octet_length(encrypted_matter_meta) > 0`,
      [userId, Buffer.alloc(0)],
    );

    await client.query(
      `UPDATE dispatch_batches
       SET encrypted_batch_label = NULL
       WHERE creator_user_id = $1
         AND encrypted_batch_label IS NOT NULL`,
      [userId],
    );

    const clearedPrfRes = await client.query<{ id: string }>(
      `UPDATE passkeys
       SET prf_salt = NULL,
           prf_wrapped_vault_key = NULL,
           prf_enrolled_at = NULL
       WHERE user_id = $1
         AND prf_wrapped_vault_key IS NOT NULL
       RETURNING id`,
      [userId],
    );

    const revokedSessionsRes = await client.query<{ id: string }>(
      `DELETE FROM sessions
       WHERE user_id = $1
       RETURNING id`,
      [userId],
    );

    const revokedApiKeysRes = await client.query<{ id: string }>(
      `UPDATE api_keys
       SET revoked_at = NOW()
       WHERE user_id = $1
         AND revoked_at IS NULL
       RETURNING id`,
      [userId],
    );

    await client.query(`DELETE FROM recovery_challenges WHERE user_id = $1`, [
      userId,
    ]);
    await client.query(`DELETE FROM mfa_login_challenges WHERE user_id = $1`, [
      userId,
    ]);

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: userId,
      actorUserId: userId,
      eventType: "password.reset_email",
      targetId: resetToken.id,
      metadata: {
        previous_key_version: previousVersion,
        new_key_version: insertedKey.version,
        revoked_sessions: revokedSessionsRes.rowCount ?? 0,
        revoked_api_keys: revokedApiKeysRes.rowCount ?? 0,
        cleared_prf_count: clearedPrfRes.rowCount ?? 0,
      },
      ipHash,
    });

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: userId,
      actorUserId: userId,
      eventType: "identity_key.rotated",
      targetId: insertedKey.id,
      metadata: {
        reason: "email_password_reset",
        previous_version: previousVersion,
        new_version: insertedKey.version,
      },
      ipHash,
    });

    return {
      ok: true as const,
      keyVersion: insertedKey.version,
      revokedSessions: revokedSessionsRes.rowCount ?? 0,
      revokedApiKeys: revokedApiKeysRes.rowCount ?? 0,
      clearedPrfCount: clearedPrfRes.rowCount ?? 0,
    };
  });

  if (!outcome.ok) {
    void emitSentinelSignal({
      signalType: "auth.recovery_failed",
      severity: outcome.status >= 500 ? "high" : "medium",
      routeKey: "POST /api/auth/password-reset/complete",
      statusCode: outcome.status,
      ruleKey: "auth.mfa_bruteforce",
      ipHash,
      targetType: "ip_hash",
      targetId: ipHash,
      metadata: { status_code: outcome.status },
    }).catch(() => undefined);
    return jsonNoStore(
      {
        error: outcome.error,
        ...("code" in outcome && outcome.code ? { code: outcome.code } : {}),
      },
      outcome.status,
    );
  }

  return jsonNoStore({
    ok: true,
    key_version: outcome.keyVersion,
    revoked_sessions: outcome.revokedSessions,
    revoked_api_keys: outcome.revokedApiKeys,
    cleared_prf_count: outcome.clearedPrfCount,
  });
}
