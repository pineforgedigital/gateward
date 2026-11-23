import { encodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { hashClientIp } from "@/lib/security/ip-hash";
import { createPresignedGetUrls, deleteTransferChunks } from "@/lib/storage/s3";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface RevealRow {
  id: string;
  encrypted_metadata: Buffer;
  chunk_count: number;
  total_size_bytes: string;
  burn_after_view: boolean;
  expires_at: Date;
}

interface ExpiredRow {
  chunk_count: number;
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
  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return unavailableResponse();
  }

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const activeResult = await client.query<RevealRow>(
      `UPDATE transfers
       SET download_count = download_count + 1,
           status = CASE WHEN burn_after_view THEN 'burned' ELSE status END
       WHERE id = $1
         AND status = 'active'
         AND expires_at > NOW()
       RETURNING id, encrypted_metadata, chunk_count, total_size_bytes, burn_after_view, expires_at`,
      [id],
    );

    const activeRow = activeResult.rows[0];
    if (activeRow) {
      await client.query(
        `INSERT INTO audit_events (transfer_id, event_type, ip_hash)
         VALUES ($1, 'revealed', $2)`,
        [activeRow.id, ipHash],
      );
      return { kind: "active" as const, row: activeRow };
    }

    const expiredResult = await client.query<ExpiredRow>(
      `UPDATE transfers
       SET status = 'expired'
       WHERE id = $1
         AND status = 'active'
         AND expires_at <= NOW()
       RETURNING chunk_count`,
      [id],
    );

    const expiredRow = expiredResult.rows[0];
    return {
      kind: "unavailable" as const,
      expiredChunkCount: expiredRow ? expiredRow.chunk_count : null,
    };
  });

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
