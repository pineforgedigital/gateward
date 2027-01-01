import { z } from "zod";
import { hashAuthVerifier, verifyAuthVerifier } from "@/lib/auth/password";
import { getCurrentSession } from "@/lib/auth/session";
import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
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

const changePasswordSchema = z.object({
  current_auth_verifier: base64UrlByteLength(32, 32, "current_auth_verifier"),
  new_kdf_salt: base64UrlByteLength(16, 16, "new_kdf_salt"),
  new_auth_verifier: base64UrlByteLength(32, 32, "new_auth_verifier"),
  new_encrypted_private_key: base64UrlByteLength(
    48,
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
          48,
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

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = changePasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid password rotation parameters.",
      },
      400,
    );
  }

  const {
    current_auth_verifier,
    new_kdf_salt,
    new_auth_verifier,
    new_encrypted_private_key,
    rewrapped_labels,
    rewrapped_matters,
    rewrapped_batches,
    rewrapped_user_keys,
  } = parsed.data;

  // Reject duplicate transfer IDs, matter IDs, and duplicate key versions up front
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

  const snapshotRes = await query<{ password_verifier_hash: string | null }>(
    `SELECT password_verifier_hash
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [session.user.id],
  );
  const snapshotHash = snapshotRes.rows[0]?.password_verifier_hash ?? null;
  if (!snapshotHash) {
    return jsonNoStore(
      {
        error:
          "Password rotation is unavailable for accounts without a password verifier.",
      },
      400,
    );
  }

  const currentValid = await verifyAuthVerifier(
    snapshotHash,
    current_auth_verifier,
  );
  if (!currentValid) {
    return jsonNoStore(
      { error: "Current account password verification failed." },
      401,
    );
  }

  const newVerifierHash = await hashAuthVerifier(new_auth_verifier);
  const ipHash = hashClientIp(request);

  try {
    const outcome = await withTransaction(async (client) => {
      const userRes = await client.query<{
        id: string;
        password_verifier_hash: string | null;
      }>(
        `SELECT id, password_verifier_hash
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [session.user.id],
      );
      const user = userRes.rows[0];
      if (!user || !user.password_verifier_hash) {
        return {
          ok: false as const,
          status: 400,
          error: "Password rotation is unavailable for accounts without a password verifier.",
        };
      }

      if (user.password_verifier_hash !== snapshotHash) {
        return {
          ok: false as const,
          status: 401,
          error: "Current account password verification failed.",
        };
      }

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
        if (rewrapped_user_keys.length > 0) {
          await client.query(
            `UPDATE user_keys uk
             SET encrypted_private_key = v.encrypted_private_key
             FROM unnest($2::int[], $3::bytea[]) AS v(version, encrypted_private_key)
             WHERE uk.user_id = $1
               AND uk.version = v.version`,
            [
              session.user.id,
              rewrapped_user_keys.map((item) => item.version),
              rewrapped_user_keys.map((item) =>
                Buffer.from(decodeBase64Url(item.encrypted_private_key)),
              ),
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

      if (rewrapped_labels.length > 0) {
        await client.query(
          `UPDATE transfers t
           SET encrypted_sender_label = v.encrypted_sender_label
           FROM unnest($1::uuid[], $2::bytea[]) AS v(id, encrypted_sender_label)
           WHERE t.id = v.id
             AND (
               t.sender_id = $3
               OR (t.sender_id IS NULL AND t.recipient_id = $3)
             )`,
          [
            rewrapped_labels.map((item) => item.transfer_id),
            rewrapped_labels.map((item) =>
              Buffer.from(decodeBase64Url(item.encrypted_sender_label)),
            ),
            session.user.id,
          ],
        );
      }

      if (rewrapped_matters.length > 0) {
        await client.query(
          `UPDATE matters m
           SET encrypted_matter_meta = v.encrypted_matter_meta,
               updated_at = NOW()
           FROM unnest($1::uuid[], $2::bytea[]) AS v(id, encrypted_matter_meta)
           WHERE m.id = v.id
             AND m.creator_user_id = $3
             AND m.organization_id IS NULL`,
          [
            rewrapped_matters.map((item) => item.matter_id),
            rewrapped_matters.map((item) =>
              Buffer.from(decodeBase64Url(item.encrypted_matter_meta)),
            ),
            session.user.id,
          ],
        );
      }

      if (rewrapped_batches.length > 0) {
        await client.query(
          `UPDATE dispatch_batches db
           SET encrypted_batch_label = v.encrypted_batch_label
           FROM unnest($1::uuid[], $2::bytea[]) AS v(id, encrypted_batch_label)
           WHERE db.id = v.id
             AND db.creator_user_id = $3`,
          [
            rewrapped_batches.map((item) => item.batch_id),
            rewrapped_batches.map((item) =>
              Buffer.from(decodeBase64Url(item.encrypted_batch_label)),
            ),
            session.user.id,
          ],
        );
      }

      // Clear stale Passkey PRF vault blobs wrapped under the old rawKek.
      await client.query(
        `UPDATE passkeys
         SET prf_salt = NULL,
             prf_wrapped_vault_key = NULL,
             prf_enrolled_at = NULL
         WHERE user_id = $1`,
        [session.user.id],
      );

      // Revoke all other active sessions while keeping the caller signed in.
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
          rewrapped_label_count: rewrapped_labels.length,
          revoked_other_sessions: revokedOtherRes.rowCount ?? 0,
          revoked_api_keys: revokedKeysRes.rowCount ?? 0,
        },
        ipHash,
      });

      return {
        ok: true as const,
        rewrappedLabelCount: rewrapped_labels.length,
        revokedOtherSessions: revokedOtherRes.rowCount ?? 0,
      };
    });

    if (!outcome.ok) {
      return jsonNoStore({ error: outcome.error }, outcome.status);
    }

    return jsonNoStore({
      ok: true,
      rewrapped_label_count: outcome.rewrappedLabelCount,
      revoked_other_sessions: outcome.revokedOtherSessions,
    });
  } catch (error) {
    if (error instanceof KeySyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Identity key versions changed during password rotation. Reload and try again.",
          code: "KEY_SYNC_CONFLICT",
        },
        409,
      );
    }
    if (error instanceof MatterSyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Encrypted personal matters changed during password rotation. Reload and try again.",
          code: "MATTER_SYNC_CONFLICT",
        },
        409,
      );
    }
    if (error instanceof BatchSyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Encrypted dispatch batch labels changed during password rotation. Reload and try again.",
          code: "BATCH_SYNC_CONFLICT",
        },
        409,
      );
    }
    if (error instanceof LabelSyncConflictError) {
      return jsonNoStore(
        {
          error:
            "Encrypted transfer labels changed during password rotation. Reload and try again.",
          code: "LABEL_SYNC_CONFLICT",
        },
        409,
      );
    }
    throw error;
  }
}
