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

interface UserKeySlotRow {
  public_key: Buffer;
}

interface LabeledTransferRow {
  id: string;
  encrypted_sender_label: Buffer;
}

interface UserKeyRow {
  version: number;
  status: string;
  encrypted_private_key: Buffer;
}

interface PersonalMatterRow {
  id: string;
  encrypted_matter_meta: Buffer;
}

interface LabeledBatchRow {
  id: string;
  encrypted_batch_label: Buffer;
}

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

  const [userRes, labelsRes, keysRes, mattersRes, batchesRes] = await Promise.all([
    query<UserKeySlotRow>(
      `SELECT public_key
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    query<LabeledTransferRow>(
      `SELECT id, encrypted_sender_label
       FROM transfers
       WHERE (
         sender_id = $1
         OR (sender_id IS NULL AND recipient_id = $1)
       )
         AND encrypted_sender_label IS NOT NULL
       ORDER BY created_at DESC`,
      [session.user.id],
    ),
    query<UserKeyRow>(
      `SELECT version, status, encrypted_private_key
       FROM user_keys
       WHERE user_id = $1
         AND status IN ('active', 'decrypt_only')
       ORDER BY version DESC`,
      [session.user.id],
    ),
    query<PersonalMatterRow>(
      `SELECT id, encrypted_matter_meta
       FROM matters
       WHERE creator_user_id = $1
         AND organization_id IS NULL
         AND status <> 'burned'
         AND octet_length(encrypted_matter_meta) > 0
       ORDER BY created_at DESC`,
      [session.user.id],
    ),
    query<LabeledBatchRow>(
      `SELECT id, encrypted_batch_label
       FROM dispatch_batches
       WHERE creator_user_id = $1
         AND encrypted_batch_label IS NOT NULL
       ORDER BY created_at DESC`,
      [session.user.id],
    ),
  ]);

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
    labeled_transfers: labelsRes.rows.map((row) => ({
      id: row.id,
      encrypted_sender_label: encodeBase64Url(
        new Uint8Array(row.encrypted_sender_label),
      ),
    })),
    personal_matters: mattersRes.rows.map((row) => ({
      id: row.id,
      encrypted_matter_meta: encodeBase64Url(
        new Uint8Array(row.encrypted_matter_meta),
      ),
    })),
    labeled_batches: batchesRes.rows.map((row) => ({
      id: row.id,
      encrypted_batch_label: encodeBase64Url(
        new Uint8Array(row.encrypted_batch_label),
      ),
    })),
    user_keys: keysRes.rows.map((row) => ({
      version: row.version,
      status: row.status,
      encrypted_private_key: encodeBase64Url(
        new Uint8Array(row.encrypted_private_key),
      ),
    })),
  });
}
