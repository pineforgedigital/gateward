import type { PoolClient } from "pg";
import { AES_GCM_OVERHEAD_BYTES, CHUNK_SIZE_BYTES } from "@/lib/crypto";
import {
  listRoomItemChunks,
  listTransferChunks,
  type StoredChunkInfo,
} from "@/lib/storage/s3";

export interface MismatchedChunkInfo {
  readonly chunkIndex: number;
  readonly expectedBytes: number;
  readonly actualBytes: number;
}

export type ChunkVerificationResult =
  | {
      readonly ok: true;
      readonly chunks: StoredChunkInfo[];
      readonly totalStoredBytes: number;
    }
  | {
      readonly ok: false;
      readonly missingChunks: number[];
      readonly mismatchedChunks: MismatchedChunkInfo[];
      readonly extraChunks: number[];
      readonly error: string;
    };

/**
 * Computes exact expected AES-256-GCM wire byte length (`plaintext + 28B overhead`)
 * for chunk `chunkIndex`, handling `totalSizeBytes === 0` (`28` bytes) and exact 5 MiB boundaries.
 */
export function expectedChunkCiphertextBytes(
  totalSizeBytes: number,
  chunkCount: number,
  chunkIndex: number,
): number {
  if (
    !Number.isSafeInteger(totalSizeBytes) ||
    totalSizeBytes < 0 ||
    !Number.isSafeInteger(chunkCount) ||
    chunkCount < 1 ||
    !Number.isSafeInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= chunkCount
  ) {
    throw new Error(
      `Invalid chunk bounds (totalSizeBytes=${totalSizeBytes}, chunkCount=${chunkCount}, chunkIndex=${chunkIndex}).`,
    );
  }

  if (totalSizeBytes === 0) {
    return AES_GCM_OVERHEAD_BYTES;
  }

  const isLast = chunkIndex === chunkCount - 1;
  const plaintextBytes = isLast
    ? totalSizeBytes - (chunkCount - 1) * CHUNK_SIZE_BYTES
    : CHUNK_SIZE_BYTES;

  if (plaintextBytes < 0 || plaintextBytes > CHUNK_SIZE_BYTES) {
    throw new Error(
      `Chunk ${chunkIndex} plaintext length (${plaintextBytes}) violates chunkCount=${chunkCount} and totalSizeBytes=${totalSizeBytes}.`,
    );
  }

  return plaintextBytes + AES_GCM_OVERHEAD_BYTES;
}

/**
 * Pure verifier comparing stored S3/MinIO chunk objects against declared `chunkCount` & `totalSizeBytes`.
 */
export function evaluateStoredChunks(
  stored: readonly StoredChunkInfo[],
  chunkCount: number,
  totalSizeBytes: number,
): ChunkVerificationResult {
  const byIndex = new Map<number, StoredChunkInfo>();
  const extraChunks: number[] = [];

  for (const item of stored) {
    if (item.chunkIndex < 0 || item.chunkIndex >= chunkCount) {
      extraChunks.push(item.chunkIndex);
      continue;
    }
    byIndex.set(item.chunkIndex, item);
  }

  const missingChunks: number[] = [];
  const mismatchedChunks: MismatchedChunkInfo[] = [];
  const verifiedChunks: StoredChunkInfo[] = [];
  let totalStoredBytes = 0;

  for (let i = 0; i < chunkCount; i++) {
    const found = byIndex.get(i);
    if (!found) {
      missingChunks.push(i);
      continue;
    }

    const expectedBytes = expectedChunkCiphertextBytes(
      totalSizeBytes,
      chunkCount,
      i,
    );
    if (found.sizeBytes !== expectedBytes) {
      mismatchedChunks.push({
        chunkIndex: i,
        expectedBytes,
        actualBytes: found.sizeBytes,
      });
      continue;
    }

    totalStoredBytes += found.sizeBytes;
    verifiedChunks.push(found);
  }

  if (
    missingChunks.length > 0 ||
    mismatchedChunks.length > 0 ||
    extraChunks.length > 0
  ) {
    const parts: string[] = [];
    if (missingChunks.length > 0) {
      parts.push(`missing chunk(s): ${missingChunks.slice(0, 10).join(", ")}`);
    }
    if (mismatchedChunks.length > 0) {
      parts.push(
        `size mismatch on chunk(s): ${mismatchedChunks
          .slice(0, 5)
          .map((m) => `${m.chunkIndex} (${m.actualBytes} != ${m.expectedBytes})`)
          .join(", ")}`,
      );
    }
    if (extraChunks.length > 0) {
      parts.push(`unexpected chunk index(es): ${extraChunks.slice(0, 5).join(", ")}`);
    }

    return {
      ok: false,
      missingChunks,
      mismatchedChunks,
      extraChunks,
      error: `Upload integrity check failed (${parts.join("; ")}).`,
    };
  }

  return {
    ok: true,
    chunks: verifiedChunks,
    totalStoredBytes,
  };
}

/**
 * Verifies against S3/MinIO directly that all expected encrypted chunks are stored with exact byte lengths.
 */
export async function verifyTransferChunksInStorage(
  transferId: string,
  chunkCount: number,
  totalSizeBytes: number,
  storageOrgId?: string | null,
): Promise<ChunkVerificationResult> {
  const stored = await listTransferChunks(transferId, storageOrgId);
  return evaluateStoredChunks(stored, chunkCount, totalSizeBytes);
}

/**
 * Persists verified S3 chunk metadata into `transfer_chunks` inside the caller's transaction.
 */
export async function persistVerifiedChunks(
  client: PoolClient,
  transferId: string,
  chunks: readonly StoredChunkInfo[],
): Promise<void> {
  if (chunks.length === 0) return;

  const indices = chunks.map((c) => c.chunkIndex);
  const sizes = chunks.map((c) => c.sizeBytes);
  const etags = chunks.map((c) => c.etag);

  await client.query(
    `INSERT INTO transfer_chunks (transfer_id, chunk_index, size_bytes, etag)
     SELECT $1, idx, sz, etag
     FROM UNNEST($2::int[], $3::bigint[], $4::text[]) AS t(idx, sz, etag)
     ON CONFLICT (transfer_id, chunk_index) DO UPDATE
       SET size_bytes = EXCLUDED.size_bytes,
           etag = EXCLUDED.etag,
           uploaded_at = NOW()`,
    [transferId, indices, sizes, etags],
  );
}

/**
 * Verifies against S3/MinIO directly that all expected encrypted room item chunks
 * are stored with exact byte lengths.
 */
export async function verifyRoomItemChunksInStorage(
  roomId: string,
  itemId: string,
  chunkCount: number,
  totalSizeBytes: number,
  storageOrgId?: string | null,
): Promise<ChunkVerificationResult> {
  const stored = await listRoomItemChunks(roomId, itemId, storageOrgId);
  return evaluateStoredChunks(stored, chunkCount, totalSizeBytes);
}

/**
 * Persists verified S3 chunk metadata into `room_item_chunks` inside the caller's transaction.
 */
export async function persistVerifiedRoomItemChunks(
  client: PoolClient,
  itemId: string,
  chunks: readonly StoredChunkInfo[],
): Promise<void> {
  if (chunks.length === 0) return;

  const indices = chunks.map((c) => c.chunkIndex);
  const sizes = chunks.map((c) => c.sizeBytes);
  const etags = chunks.map((c) => c.etag);

  await client.query(
    `INSERT INTO room_item_chunks (item_id, chunk_index, size_bytes, etag)
     SELECT $1, idx, sz, etag
     FROM UNNEST($2::int[], $3::bigint[], $4::text[]) AS t(idx, sz, etag)
     ON CONFLICT (item_id, chunk_index) DO UPDATE
       SET size_bytes = EXCLUDED.size_bytes,
           etag = EXCLUDED.etag,
           uploaded_at = NOW()`,
    [itemId, indices, sizes, etags],
  );
}

/**
 * Computes Burn-After-View download grace window (15m..60m) scaled to chunk count
 * so the reaper never shreds active multi-GiB streams before `/confirm-burn`.
 */
export function computeBurnGraceSeconds(chunkCount: number): number {
  const safeCount = Math.max(1, Math.trunc(chunkCount));
  return Math.min(3600, Math.max(900, 300 + safeCount * 15));
}
