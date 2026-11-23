import { createHash, randomUUID } from "node:crypto";
import {
  computeRecoveryProof,
  encodeBase64Url,
  generateIdentityKeyPair,
} from "@/lib/crypto";
import { query } from "@/lib/db";
import { recoveryInitSchema } from "@/lib/auth/validation";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface RecoveryUserRow {
  id: string;
  public_key: Buffer;
  recovery_encrypted_private_key: Buffer;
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

  const parsed = recoveryInitSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore({ error: "Enter a valid email address." }, 400);
  }

  const result = await query<RecoveryUserRow>(
    `SELECT id, public_key, recovery_encrypted_private_key
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [parsed.data.email],
  );

  const user = result.rows[0];
  if (!user) {
    return jsonNoStore(
      { error: "Unable to initiate recovery for that account." },
      404,
    );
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
    [challengeId, user.id, expectedProofHash],
  );

  return jsonNoStore({
    challenge_id: challengeId,
    server_ephemeral_public_key: encodeBase64Url(serverEphemeral.publicKey),
    recovery_encrypted_private_key: encodeBase64Url(
      new Uint8Array(user.recovery_encrypted_private_key),
    ),
  });
}
