import { createHash, timingSafeEqual } from "node:crypto";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashAuthVerifier } from "@/lib/auth/password";
import { recoveryCompleteSchema } from "@/lib/auth/validation";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  resolveTightenedRateLimit,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ChallengeRow {
  user_id: string;
  expected_proof_hash: string;
}

interface RecoveryTargetUserRow {
  id: string;
  email: string;
  suspended_at: Date | null;
}

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }
  const tightenedHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: clientIpHash,
    actions: ["rate_limit_tighten"],
  });
  const limited = await enforceIpRateLimit(
    request,
    resolveTightenedRateLimit(RATE_LIMITS.auth, tightenedHit),
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/auth/recovery/complete",
      statusCode: 429,
      ruleKey: "auth.mfa_bruteforce",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
    }).catch(() => undefined);
    return limited;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = recoveryCompleteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: "Invalid recovery completion parameters." },
      400,
    );
  }

  const {
    challenge_id,
    recovery_proof,
    kdf_salt,
    auth_verifier,
    encrypted_private_key,
  } = parsed.data;

  const actualProofHashHex = createHash("sha256")
    .update(decodeBase64Url(recovery_proof))
    .digest("hex");

  const newPasswordVerifierHash = await hashAuthVerifier(auth_verifier);

  const outcome = await withTransaction(async (client) => {
    const challengeRes = await client.query<ChallengeRow>(
      `DELETE FROM recovery_challenges
       WHERE id = $1
         AND expires_at > NOW()
       RETURNING user_id, expected_proof_hash`,
      [challenge_id],
    );

    const challenge = challengeRes.rows[0];
    if (!challenge) {
      return { ok: false as const, status: 401, error: "Recovery challenge expired or invalid." };
    }

    const expectedBuf = Buffer.from(challenge.expected_proof_hash, "hex");
    const actualBuf = Buffer.from(actualProofHashHex, "hex");
    if (
      expectedBuf.byteLength !== actualBuf.byteLength ||
      !timingSafeEqual(expectedBuf, actualBuf)
    ) {
      return {
        ok: false as const,
        status: 401,
        error: "Zero-knowledge recovery proof verification failed.",
        userId: challenge.user_id,
      };
    }

    const userRes = await client.query<RecoveryTargetUserRow>(
      `SELECT id, email, suspended_at
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [challenge.user_id],
    );
    const targetUser = userRes.rows[0];
    if (
      !targetUser ||
      targetUser.suspended_at !== null ||
      isOperatorEmail(targetUser.email)
    ) {
      return {
        ok: false as const,
        status: 401,
        error: "Recovery challenge expired or invalid.",
      };
    }

    await client.query(
      `UPDATE users
       SET password_verifier_hash = $2,
           kdf_salt = $3,
           encrypted_private_key = $4,
           updated_at = NOW()
       WHERE id = $1`,
      [
        challenge.user_id,
        newPasswordVerifierHash,
        Buffer.from(decodeBase64Url(kdf_salt)),
        Buffer.from(decodeBase64Url(encrypted_private_key)),
      ],
    );

    await client.query(
      `UPDATE user_keys
       SET encrypted_private_key = $2
       WHERE user_id = $1
         AND status = 'active'`,
      [challenge.user_id, Buffer.from(decodeBase64Url(encrypted_private_key))],
    );

    // Clear metadata wrapped under the forgotten password KEK so subsequent rotations stay synced.
    await client.query(
      `UPDATE transfers
       SET encrypted_sender_label = NULL
       WHERE (
         sender_id = $1
         OR (sender_id IS NULL AND recipient_id = $1)
       )
         AND encrypted_sender_label IS NOT NULL`,
      [challenge.user_id],
    );

    await client.query(
      `UPDATE matters
       SET encrypted_matter_meta = $2,
           status = CASE WHEN status = 'active' THEN 'closed' ELSE status END,
           updated_at = NOW()
       WHERE creator_user_id = $1
         AND organization_id IS NULL
         AND octet_length(encrypted_matter_meta) > 0`,
      [challenge.user_id, Buffer.alloc(0)],
    );

    await client.query(
      `UPDATE dispatch_batches
       SET encrypted_batch_label = NULL
       WHERE creator_user_id = $1
         AND encrypted_batch_label IS NOT NULL`,
      [challenge.user_id],
    );

    // Invalidate all existing sessions, pending auth/reset challenges, API keys, and PRF blobs.
    await client.query(`DELETE FROM sessions WHERE user_id = $1`, [
      challenge.user_id,
    ]);
    await client.query(`DELETE FROM recovery_challenges WHERE user_id = $1`, [
      challenge.user_id,
    ]);
    await client.query(`DELETE FROM mfa_login_challenges WHERE user_id = $1`, [
      challenge.user_id,
    ]);
    await client.query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [
      challenge.user_id,
    ]);
    await client.query(
      `UPDATE api_keys
       SET revoked_at = NOW()
       WHERE user_id = $1
         AND revoked_at IS NULL`,
      [challenge.user_id],
    );
    await client.query(
      `UPDATE passkeys
       SET prf_salt = NULL,
           prf_wrapped_vault_key = NULL,
           prf_enrolled_at = NULL
       WHERE user_id = $1`,
      [challenge.user_id],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: challenge.user_id,
      actorUserId: challenge.user_id,
      eventType: "password.changed",
      targetId: challenge.user_id,
      metadata: { via: "recovery_key", revoked_sessions: true },
      ipHash: clientIpHash,
    });

    return { ok: true as const };
  });

  if (!outcome.ok) {
    void emitSentinelSignal({
      signalType: "auth.recovery_failed",
      severity: "medium",
      routeKey: "POST /api/auth/recovery/complete",
      statusCode: outcome.status,
      ruleKey: "auth.mfa_bruteforce",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
      actor:
        "userId" in outcome && outcome.userId
          ? { userId: outcome.userId }
          : undefined,
      metadata: { status_code: outcome.status },
    }).catch(() => undefined);
    return jsonNoStore({ error: outcome.error }, outcome.status);
  }

  return jsonNoStore({ ok: true });
}
