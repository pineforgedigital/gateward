import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { hashAuthVerifier } from "@/lib/auth/password";
import { getCurrentSession } from "@/lib/auth/session";
import {
  kdfSaltSchema,
  recoveryProofSchema,
  authVerifierSchema,
} from "@/lib/auth/validation";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

function base64UrlByteLength(min: number, max: number, label: string) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be valid Base64URL.`)
    .refine((value) => {
      try {
        const len = decodeBase64Url(value).byteLength;
        return len >= min && len <= max;
      } catch {
        return false;
      }
    }, `${label} has an invalid byte length.`);
}

const passkeyResetCompleteSchema = z.object({
  challenge_id: z.string().uuid(),
  recovery_proof: recoveryProofSchema,
  new_kdf_salt: kdfSaltSchema,
  new_auth_verifier: authVerifierSchema,
  new_encrypted_private_key: base64UrlByteLength(
    40,
    512,
    "new_encrypted_private_key",
  ),
  rewrapped_labels: z
    .array(
      z.object({
        transfer_id: z.string().uuid(),
        encrypted_sender_label: base64UrlByteLength(
          28,
          8 * 1024,
          "encrypted_sender_label",
        ),
      }),
    )
    .max(500)
    .default([]),
  rewrapped_matters: z
    .array(
      z.object({
        matter_id: z.string().uuid(),
        encrypted_matter_meta: base64UrlByteLength(
          28,
          8 * 1024,
          "encrypted_matter_meta",
        ),
      }),
    )
    .max(500)
    .default([]),
  rewrapped_batches: z
    .array(
      z.object({
        batch_id: z.string().uuid(),
        encrypted_batch_label: base64UrlByteLength(
          28,
          8 * 1024,
          "encrypted_batch_label",
        ),
      }),
    )
    .max(500)
    .default([]),
  rewrapped_user_keys: z
    .array(
      z.object({
        version: z.number().int().min(1),
        encrypted_private_key: base64UrlByteLength(
          40,
          512,
          "encrypted_private_key",
        ),
      }),
    )
    .max(100)
    .optional(),
});

class LabelSyncConflictError extends Error {}
class MatterSyncConflictError extends Error {}
class BatchSyncConflictError extends Error {}
class KeySyncConflictError extends Error {}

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

  const parsed = passkeyResetCompleteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid Passkey-assisted password reset parameters.",
      },
      400,
    );
  }

  const {
    challenge_id,
    recovery_proof,
    new_kdf_salt,
    new_auth_verifier,
    new_encrypted_private_key,
    rewrapped_labels,
    rewrapped_matters,
    rewrapped_batches,
    rewrapped_user_keys,
  } = parsed.data;

  const providedIds = new Set<string>();
  for (const item of rewrapped_labels) {
    if (providedIds.has(item.transfer_id)) {
      return jsonNoStore(
        { error: "Duplicate transfer_id in rewrapped_labels." },
        400,
      );
    }
    providedIds.add(item.transfer_id);
  }

  const providedMatterIds = new Set<string>();
  for (const item of rewrapped_matters) {
    if (providedMatterIds.has(item.matter_id)) {
      return jsonNoStore(
        { error: "Duplicate matter_id in rewrapped_matters." },
        400,
      );
    }
    providedMatterIds.add(item.matter_id);
  }

  const providedBatchIds = new Set<string>();
  for (const item of rewrapped_batches) {
    if (providedBatchIds.has(item.batch_id)) {
      return jsonNoStore(
        { error: "Duplicate batch_id in rewrapped_batches." },
        400,
      );
    }
    providedBatchIds.add(item.batch_id);
  }

  const providedKeyVersions = new Map<number, string>();
  if (rewrapped_user_keys) {
    for (const item of rewrapped_user_keys) {
      if (providedKeyVersions.has(item.version)) {
        return jsonNoStore(
          { error: "Duplicate version in rewrapped_user_keys." },
          400,
        );
      }
      providedKeyVersions.set(item.version, item.encrypted_private_key);
    }
  }

  const actualProofHashHex = createHash("sha256")
    .update(decodeBase64Url(recovery_proof))
    .digest("hex");
  const newVerifierHash = await hashAuthVerifier(new_auth_verifier);
  const ipHash = hashClientIp(request);

  try {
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
          error: "Vault possession challenge expired or invalid.",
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
          error: "Cryptographic key-possession proof failed.",
        };
      }

      await client.query(
        `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
        [session.user.id],
      );

      const lockedLabelsRes = await client.query<{ id: string }>(
        `SELECT id
         FROM transfers
         WHERE (
           sender_id = $1
           OR (sender_id IS NULL AND recipient_id = $1)
         )
           AND encrypted_sender_label IS NOT NULL
         FOR UPDATE`,
        [session.user.id],
      );

      if (lockedLabelsRes.rows.length !== rewrapped_labels.length) {
        throw new LabelSyncConflictError();
      }
      for (const row of lockedLabelsRes.rows) {
        if (!providedIds.has(row.id)) {
          throw new LabelSyncConflictError();
        }
      }

      const lockedMattersRes = await client.query<{ id: string }>(
        `SELECT id
         FROM matters
         WHERE creator_user_id = $1
           AND organization_id IS NULL
           AND status <> 'burned'
           AND octet_length(encrypted_matter_meta) > 0
         FOR UPDATE`,
        [session.user.id],
      );
      if (lockedMattersRes.rows.length !== rewrapped_matters.length) {
        throw new MatterSyncConflictError();
      }
      for (const row of lockedMattersRes.rows) {
        if (!providedMatterIds.has(row.id)) {
          throw new MatterSyncConflictError();
        }
      }

      const lockedBatchesRes = await client.query<{ id: string }>(
        `SELECT id
         FROM dispatch_batches
         WHERE creator_user_id = $1
           AND encrypted_batch_label IS NOT NULL
         FOR UPDATE`,
        [session.user.id],
      );
      if (lockedBatchesRes.rows.length !== rewrapped_batches.length) {
        throw new BatchSyncConflictError();
      }
      for (const row of lockedBatchesRes.rows) {
        if (!providedBatchIds.has(row.id)) {
          throw new BatchSyncConflictError();
        }
      }

      const lockedUserKeysRes = await client.query<{
        version: number;
        status: string;
      }>(
        `SELECT version, status
         FROM user_keys
         WHERE user_id = $1
           AND status IN ('active', 'decrypt_only')
         FOR UPDATE`,
        [session.user.id],
      );

      if (rewrapped_user_keys !== undefined) {
        if (lockedUserKeysRes.rows.length !== providedKeyVersions.size) {
          throw new KeySyncConflictError();
        }
        for (const keyRow of lockedUserKeysRes.rows) {
          if (!providedKeyVersions.has(keyRow.version)) {
            throw new KeySyncConflictError();
          }
        }
      } else if (lockedUserKeysRes.rows.length > 1) {
        throw new KeySyncConflictError();
      }

      await client.query(
        `UPDATE users
         SET password_verifier_hash = $2,
             kdf_salt = $3,
             encrypted_private_key = $4,
             updated_at = NOW()
         WHERE id = $1`,
        [
          session.user.id,
          newVerifierHash,
          Buffer.from(decodeBase64Url(new_kdf_salt)),
          Buffer.from(decodeBase64Url(new_encrypted_private_key)),
        ],
      );

      if (rewrapped_user_keys !== undefined) {
        for (const item of rewrapped_user_keys) {
          await client.query(
            `UPDATE user_keys
             SET encrypted_private_key = $3
             WHERE user_id = $1
               AND version = $2`,
            [
              session.user.id,
              item.version,
              Buffer.from(decodeBase64Url(item.encrypted_private_key)),
            ],
          );
        }
      } else if (lockedUserKeysRes.rows.length === 1) {
        await client.query(
          `UPDATE user_keys
           SET encrypted_private_key = $3
           WHERE user_id = $1
             AND version = $2`,
          [
            session.user.id,
            lockedUserKeysRes.rows[0]!.version,
            Buffer.from(decodeBase64Url(new_encrypted_private_key)),
          ],
        );
      }

      for (const item of rewrapped_labels) {
        await client.query(
          `UPDATE transfers
           SET encrypted_sender_label = $2
           WHERE id = $1
             AND (
               sender_id = $3
               OR (sender_id IS NULL AND recipient_id = $3)
             )`,
          [
            item.transfer_id,
            Buffer.from(decodeBase64Url(item.encrypted_sender_label)),
            session.user.id,
          ],
        );
      }

      for (const item of rewrapped_matters) {
        await client.query(
          `UPDATE matters
           SET encrypted_matter_meta = $2,
               updated_at = NOW()
           WHERE id = $1
             AND creator_user_id = $3
             AND organization_id IS NULL`,
          [
            item.matter_id,
            Buffer.from(decodeBase64Url(item.encrypted_matter_meta)),
            session.user.id,
          ],
        );
      }

      for (const item of rewrapped_batches) {
        await client.query(
          `UPDATE dispatch_batches
           SET encrypted_batch_label = $2
           WHERE id = $1
             AND creator_user_id = $3`,
          [
            item.batch_id,
            Buffer.from(decodeBase64Url(item.encrypted_batch_label)),
            session.user.id,
          ],
        );
      }

      const clearedPrfRes = await client.query<{ id: string }>(
        `UPDATE passkeys
         SET prf_salt = NULL,
             prf_wrapped_vault_key = NULL,
             prf_enrolled_at = NULL
         WHERE user_id = $1
           AND prf_wrapped_vault_key IS NOT NULL
         RETURNING id`,
        [session.user.id],
      );

      const revokedOtherRes = await client.query<{ id: string }>(
        `DELETE FROM sessions
         WHERE user_id = $1
           AND id <> $2
         RETURNING id`,
        [session.user.id, session.sessionId],
      );

      const revokedKeysRes = await client.query<{ id: string }>(
        `UPDATE api_keys
         SET revoked_at = NOW()
         WHERE user_id = $1
           AND revoked_at IS NULL
         RETURNING id`,
        [session.user.id],
      );

      await client.query(`DELETE FROM recovery_challenges WHERE user_id = $1`, [
        session.user.id,
      ]);
      await client.query(
        `DELETE FROM mfa_login_challenges WHERE user_id = $1`,
        [session.user.id],
      );
      await client.query(
        `DELETE FROM password_reset_tokens WHERE user_id = $1`,
        [session.user.id],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: session.user.id,
        actorUserId: session.user.id,
        eventType: "password.changed",
        targetId: session.user.id,
        metadata: {
          method: "passkey_prf_reset",
          rewrapped_label_count: rewrapped_labels.length,
          revoked_other_sessions: revokedOtherRes.rowCount ?? 0,
          revoked_api_keys: revokedKeysRes.rowCount ?? 0,
          cleared_prf_count: clearedPrfRes.rowCount ?? 0,
        },
        ipHash,
      });

      return {
        ok: true as const,
        rewrappedLabelCount: rewrapped_labels.length,
        revokedOtherSessions: revokedOtherRes.rowCount ?? 0,
        clearedPrfCount: clearedPrfRes.rowCount ?? 0,
      };
    });

    if (!outcome.ok) {
      return jsonNoStore({ error: outcome.error }, outcome.status);
    }

    return jsonNoStore({
      ok: true,
      rewrapped_label_count: outcome.rewrappedLabelCount,
      revoked_other_sessions: outcome.revokedOtherSessions,
      cleared_prf_count: outcome.clearedPrfCount,
    });
  } catch (error) {
    if (error instanceof KeySyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Identity key versions changed during password reset. Reload and try again.",
          code: "KEY_SYNC_CONFLICT",
        },
        409,
      );
    }
    if (error instanceof MatterSyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Encrypted personal matters changed during password reset. Reload and try again.",
          code: "MATTER_SYNC_CONFLICT",
        },
        409,
      );
    }
    if (error instanceof BatchSyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Encrypted dispatch batch labels changed during password reset. Reload and try again.",
          code: "BATCH_SYNC_CONFLICT",
        },
        409,
      );
    }
    if (error instanceof LabelSyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Encrypted transfer labels changed during password reset. Reload and try again.",
          code: "LABEL_SYNC_CONFLICT",
        },
        409,
      );
    }
    throw error;
  }
}
