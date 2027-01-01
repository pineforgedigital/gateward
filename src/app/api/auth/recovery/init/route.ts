import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  computeRecoveryProof,
  encodeBase64Url,
  generateIdentityKeyPair,
} from "@/lib/crypto";
import { query } from "@/lib/db";
import { recoveryInitSchema } from "@/lib/auth/validation";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp, resolveIpHashPepper } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface RecoveryUserRow {
  id: string;
  public_key: Buffer;
  recovery_encrypted_private_key: Buffer;
  suspended_at: Date | null;
}

function syntheticRecoveryChallengeResponse(email: string): Response {
  const pepper = resolveIpHashPepper();
  const normalized = email.trim().toLowerCase();
  const block1 = createHmac("sha256", pepper)
    .update(`gateward-fake-rec-v1:1:${normalized}`)
    .digest();
  const block2 = createHmac("sha256", pepper)
    .update(`gateward-fake-rec-v1:2:${normalized}`)
    .digest();
  const fakeWrapped = Buffer.concat([block1, block2.subarray(0, 28)]);
  return jsonNoStore({
    challenge_id: randomUUID(),
    server_ephemeral_public_key: encodeBase64Url(randomBytes(32)),
    recovery_encrypted_private_key: encodeBase64Url(fakeWrapped),
  });
}

export async function POST(request: Request): Promise<Response> {
  const clientIpHash = hashClientIp(request);
  if (await isIpHashBlocked(clientIpHash)) {
    return jsonNoStore(
      { error: "Access denied from this network address." },
      403,
    );
  }

  const powFailure = await enforcePow(request, "password_reset");
  if (powFailure) {
    void emitSentinelSignal({
      signalType: "pow.failed",
      severity: "low",
      routeKey: "POST /api/auth/recovery/init",
      statusCode: powFailure.status,
      ruleKey: "network.pow_bypass_burst",
      ipHash: clientIpHash,
      targetType: "ip_hash",
      targetId: clientIpHash,
    }).catch(() => undefined);
    return powFailure;
  }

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

  if (isOperatorEmail(parsed.data.email)) {
    return syntheticRecoveryChallengeResponse(parsed.data.email);
  }

  const result = await query<RecoveryUserRow>(
    `SELECT id, public_key, recovery_encrypted_private_key, suspended_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [parsed.data.email],
  );

  const user = result.rows[0];
  if (!user || user.suspended_at !== null) {
    return syntheticRecoveryChallengeResponse(parsed.data.email);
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
