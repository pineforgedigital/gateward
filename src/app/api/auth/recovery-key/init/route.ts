import { createHash, randomUUID } from "node:crypto";
import { getCurrentSession } from "@/lib/auth/session";
import {
  computeRecoveryProof,
  encodeBase64Url,
  generateIdentityKeyPair,
} from "@/lib/crypto";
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
    RATE_LIMITS.auth,
  );
  if (limited) return limited;

  const userRes = await query<{ public_key: Buffer }>(
    `SELECT public_key
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [session.user.id],
  );
  const user = userRes.rows[0];
  if (!user) {
    return jsonNoStore({ error: "Account not found." }, 404);
  }

  const challengeId = randomUUID();
  const serverEphemeral = await generateIdentityKeyPair();
  let expectedProof: Uint8Array;
  try {
    expectedProof = await computeRecoveryProof(
      serverEphemeral.privateKeyPkcs8,
      new Uint8Array(user.public_key),
      challengeId,
    );
  } finally {
    serverEphemeral.privateKeyPkcs8.fill(0);
  }

  const expectedProofHash = createHash("sha256")
    .update(expectedProof)
    .digest("hex");

  await query(
    `INSERT INTO recovery_challenges (id, user_id, expected_proof_hash, expires_at)
     VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')`,
    [challengeId, session.user.id, expectedProofHash],
  );

  return jsonNoStore({
    challenge_id: challengeId,
    server_ephemeral_public_key: encodeBase64Url(serverEphemeral.publicKey),
  });
}
