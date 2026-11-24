import { z } from "zod";
import { hashAuthVerifier, verifyAuthVerifier } from "@/lib/auth/password";
import { getCurrentSession } from "@/lib/auth/session";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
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
});

class LabelSyncConflictError extends Error {}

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
  } = parsed.data;

  // Reject duplicate transfer IDs up front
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

      const currentValid = await verifyAuthVerifier(
        user.password_verifier_hash,
        current_auth_verifier,
      );
      if (!currentValid) {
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

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: session.user.id,
        actorUserId: session.user.id,
        eventType: "password.changed",
        targetId: session.user.id,
        metadata: {
          rewrapped_label_count: rewrapped_labels.length,
          revoked_other_sessions: revokedOtherRes.rowCount ?? 0,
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
