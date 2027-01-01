import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import {
  recoveryProofSchema,
  wrappedPrivateKeySchema,
} from "@/lib/auth/validation";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const rotateRecoveryKeySchema = z.object({
  challenge_id: z.string().uuid(),
  recovery_proof: recoveryProofSchema,
  recovery_encrypted_private_key: wrappedPrivateKeySchema,
});

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.auth,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = rotateRecoveryKeySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid recovery key rotation parameters.",
      },
      400,
    );
  }

  const { challenge_id, recovery_proof, recovery_encrypted_private_key } =
    parsed.data;
  const actualProofHashHex = createHash("sha256")
    .update(decodeBase64Url(recovery_proof))
    .digest("hex");
  const wrappedRecoveryBuf = Buffer.from(
    decodeBase64Url(recovery_encrypted_private_key),
  );
  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const challengeRes = await client.query<{ expected_proof_hash: string }>(
      `DELETE FROM recovery_challenges
       WHERE id = $1
         AND user_id = $2
         AND expires_at > NOW()
       RETURNING expected_proof_hash`,
      [challenge_id, session.user.id],
    );
    const challenge = challengeRes.rows[0];
    if (!challenge) {
      return {
        ok: false as const,
        status: 401,
        error: "Recovery key challenge expired or invalid.",
      };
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
        error: "Vault key-possession proof verification failed.",
      };
    }

    const userUpdate = await client.query<{ recovery_key_rotated_at: Date }>(
      `UPDATE users
       SET recovery_encrypted_private_key = $2,
           recovery_key_rotated_at = NOW(),
           emergency_kit_saved_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING recovery_key_rotated_at`,
      [session.user.id, wrappedRecoveryBuf],
    );

    await client.query(
      `UPDATE user_keys
       SET recovery_encrypted_private_key = $2
       WHERE user_id = $1
         AND status = 'active'`,
      [session.user.id, wrappedRecoveryBuf],
    );

    await client.query(
      `DELETE FROM recovery_challenges WHERE user_id = $1`,
      [session.user.id],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "recovery_key.rotated",
      targetId: session.user.id,
      metadata: { invalidates_previous_kit: true },
      ipHash,
    });

    return {
      ok: true as const,
      rotatedAt:
        userUpdate.rows[0]?.recovery_key_rotated_at.toISOString() ??
        new Date().toISOString(),
    };
  });

  if (!outcome.ok) {
    return jsonNoStore({ error: outcome.error }, outcome.status);
  }

  return jsonNoStore({
    ok: true,
    rotated_at: outcome.rotatedAt,
  });
}
