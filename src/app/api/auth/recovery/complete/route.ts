import { createHash, timingSafeEqual } from "node:crypto";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { hashAuthVerifier } from "@/lib/auth/password";
import { recoveryCompleteSchema } from "@/lib/auth/validation";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ChallengeRow {
  user_id: string;
  expected_proof_hash: string;
}

export async function POST(request: Request): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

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

    // Invalidate all existing sessions, API keys, and password-KEK PRF vault blobs after rotation.
    await client.query(`DELETE FROM sessions WHERE user_id = $1`, [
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

    return { ok: true as const };
  });

  if (!outcome.ok) {
    return jsonNoStore({ error: outcome.error }, outcome.status);
  }

  return jsonNoStore({ ok: true });
}
