import { verifyAuthVerifier } from "@/lib/auth/password";
import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { createPresignedGetUrls, deleteTransferChunks } from "@/lib/storage/s3";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import {
  MAX_PIN_ATTEMPTS,
  revealTransferSchema,
  transferIdSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface LockedTransferRow {
  id: string;
  encrypted_metadata: Buffer;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  expires_at: Date;
  status: string;
  pin_verifier_hash: string | null;
  failed_pin_attempts: number;
}

async function purgeExpiredTransfer(
  transferId: string,
  chunkCount: number,
  ipHash: string,
): Promise<void> {
  try {
    await deleteTransferChunks(transferId, chunkCount);
    await withTransaction(async (client) => {
      const updated = await client.query<{ id: string }>(
        `UPDATE transfers
         SET storage_purged_at = NOW()
         WHERE id = $1
           AND storage_purged_at IS NULL
         RETURNING id`,
        [transferId],
      );
      if (updated.rowCount === 1) {
        await client.query(
          `INSERT INTO audit_events (transfer_id, event_type, ip_hash)
           VALUES ($1, 'expired_purged', $2)`,
          [transferId, ipHash],
        );
      }
    });
  } catch {
    // Reaper job acts as Layer 3 safety net if async storage purge fails.
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.reveal);
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  let rawBody: unknown = {};
  const bodyText = await request.text();
  if (bodyText.trim().length > 0) {
    try {
      rawBody = JSON.parse(bodyText);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  }

  const parsedBody = revealTransferSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return jsonNoStore({ error: "Invalid reveal request payload." }, 400);
  }

  const pinAuthVerifier = parsedBody.data.pin_auth_verifier;
  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const lockedRes = await client.query<LockedTransferRow>(
      `SELECT
         id,
         encrypted_metadata,
         chunk_count,
         total_size_bytes,
         burn_after_view,
         expires_at,
         status,
         pin_verifier_hash,
         failed_pin_attempts
       FROM transfers
       WHERE id = $1
       FOR UPDATE`,
      [id],
    );

    const row = lockedRes.rows[0];
    if (!row || row.status !== "active") {
      return { kind: "unavailable" as const, expiredChunkCount: null };
    }

    if (row.expires_at.getTime() <= Date.now()) {
      await client.query(
        `UPDATE transfers SET status = 'expired' WHERE id = $1`,
        [row.id],
      );
      return {
        kind: "unavailable" as const,
        expiredChunkCount: row.chunk_count,
      };
    }

    if (row.pin_verifier_hash !== null) {
      const pinValid =
        typeof pinAuthVerifier === "string" &&
        (await verifyAuthVerifier(row.pin_verifier_hash, pinAuthVerifier));

      if (!pinValid) {
        const nextAttempts = row.failed_pin_attempts + 1;
        await client.query(
          `INSERT INTO audit_events (transfer_id, event_type, ip_hash)
           VALUES ($1, 'failed_pin', $2)`,
          [row.id, ipHash],
        );

        if (nextAttempts >= MAX_PIN_ATTEMPTS) {
          await client.query(
            `UPDATE transfers
             SET failed_pin_attempts = $2,
                 status = 'burned'
             WHERE id = $1`,
            [row.id, nextAttempts],
          );
          return {
            kind: "auto_burned" as const,
            chunkCount: row.chunk_count,
          };
        }

        await client.query(
          `UPDATE transfers
           SET failed_pin_attempts = $2
           WHERE id = $1`,
          [row.id, nextAttempts],
        );
        return {
          kind: "invalid_pin" as const,
          attemptsRemaining: MAX_PIN_ATTEMPTS - nextAttempts,
        };
      }
    }

    await client.query(
      `UPDATE transfers
       SET download_count = download_count + 1,
           status = CASE WHEN burn_after_view THEN 'burned' ELSE status END
       WHERE id = $1`,
      [row.id],
    );

    await client.query(
      `INSERT INTO audit_events (transfer_id, event_type, ip_hash)
       VALUES ($1, 'revealed', $2)`,
      [row.id, ipHash],
    );

    return { kind: "active" as const, row };
  });

  if (outcome.kind === "invalid_pin") {
    return jsonNoStore(
      {
        error: "INVALID_PIN",
        attempts_remaining: outcome.attemptsRemaining,
      },
      401,
    );
  }

  if (outcome.kind === "auto_burned") {
    try {
      await deleteTransferChunks(id, outcome.chunkCount);
      await withTransaction(async (client) => {
        const purged = await client.query<{ id: string }>(
          `UPDATE transfers
           SET storage_purged_at = NOW()
           WHERE id = $1
             AND storage_purged_at IS NULL
           RETURNING id`,
          [id],
        );
        if (purged.rowCount === 1) {
          await client.query(
            `INSERT INTO audit_events (transfer_id, event_type, ip_hash)
             VALUES ($1, 'burned_auto', $2)`,
            [id, ipHash],
          );
        }
      });
    } catch {
      // Reaper job cleans up storage if immediate delete fails.
    }
    return unavailableResponse();
  }

  if (outcome.kind === "unavailable") {
    if (outcome.expiredChunkCount !== null) {
      void purgeExpiredTransfer(id, outcome.expiredChunkCount, ipHash);
    }
    return unavailableResponse();
  }

  const downloadUrls = await createPresignedGetUrls(
    outcome.row.id,
    outcome.row.chunk_count,
  );

  return jsonNoStore({
    transfer_uuid: outcome.row.id,
    encrypted_metadata: encodeBase64Url(
      new Uint8Array(outcome.row.encrypted_metadata),
    ),
    chunk_count: outcome.row.chunk_count,
    total_size_bytes: Number(outcome.row.total_size_bytes),
    burn_after_view: outcome.row.burn_after_view,
    expires_at: outcome.row.expires_at.toISOString(),
    download_urls: downloadUrls,
  });
}
