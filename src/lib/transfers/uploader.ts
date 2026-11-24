import {
  CHUNK_SIZE_BYTES,
  type ChunkByteSource,
  encryptChunk,
} from "@/lib/crypto";

export const DEFAULT_UPLOAD_CONCURRENCY = 3;
export const DEFAULT_MAX_CHUNK_RETRIES = 3;
export const DEFAULT_BASE_RETRY_DELAY_MS = 250;

export interface UploadProgressSnapshot {
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly lastChunkIndex: number;
}

export interface UploadChunksParallelParams {
  readonly source: ChunkByteSource;
  readonly payloadKey: CryptoKey;
  readonly transferUuid: string;
  readonly chunkCount: number;
  readonly uploadUrls: Record<number, string> | readonly string[];
  readonly skipChunkIndices?: ReadonlySet<number>;
  readonly concurrency?: number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly chunkSizeBytes?: number;
  readonly fetchImpl?: typeof fetch;
  readonly onProgress?: (progress: UploadProgressSnapshot) => void;
  readonly onPresignedExpired?: () => Promise<Record<number, string>>;
}

function getUploadUrlForIndex(
  uploadUrls: Record<number, string> | readonly string[],
  chunkIndex: number,
): string | undefined {
  if (Array.isArray(uploadUrls)) {
    return uploadUrls[chunkIndex];
  }
  return (uploadUrls as Record<number, string>)[chunkIndex];
}

function computeRetryDelayMs(attempt: number, baseDelayMs: number): number {
  const exponential = baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const jitter = Math.floor(Math.random() * Math.max(10, Math.round(baseDelayMs / 2)));
  return exponential + jitter;
}

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * Lazily slices, AES-256-GCM encrypts, and uploads chunks to presigned PUT URLs
 * using a bounded worker pool (`concurrency = 3`, peak ~15 MiB RAM) and exponential retry/backoff.
 */
export async function uploadEncryptedChunksParallel({
  source,
  payloadKey,
  transferUuid,
  chunkCount,
  uploadUrls,
  skipChunkIndices,
  concurrency = DEFAULT_UPLOAD_CONCURRENCY,
  maxRetries = DEFAULT_MAX_CHUNK_RETRIES,
  baseRetryDelayMs = DEFAULT_BASE_RETRY_DELAY_MS,
  chunkSizeBytes = CHUNK_SIZE_BYTES,
  fetchImpl = globalThis.fetch,
  onProgress,
  onPresignedExpired,
}: UploadChunksParallelParams): Promise<{ uploadedCount: number }> {
  const safeConcurrency = Math.max(1, Math.min(8, Math.trunc(concurrency)));
  const urlTable: Record<number, string> = {};
  const pendingIndices: number[] = [];
  let completedChunks = 0;

  for (let i = 0; i < chunkCount; i++) {
    if (skipChunkIndices?.has(i)) {
      completedChunks += 1;
    } else {
      const url = getUploadUrlForIndex(uploadUrls, i);
      if (!url) {
        throw new Error(`Missing presigned upload URL for chunk ${i}.`);
      }
      urlTable[i] = url;
      pendingIndices.push(i);
    }
  }

  onProgress?.({
    completedChunks,
    totalChunks: chunkCount,
    lastChunkIndex: Math.max(0, completedChunks - 1),
  });

  if (pendingIndices.length === 0) {
    return { uploadedCount: 0 };
  }

  let cursor = 0;
  let uploadedCount = 0;
  let refreshedPromise: Promise<Record<number, string>> | null = null;

  async function refreshUrlsOnce(): Promise<void> {
    if (!onPresignedExpired) return;
    if (!refreshedPromise) {
      refreshedPromise = onPresignedExpired();
    }
    const fresh = await refreshedPromise;
    refreshedPromise = null;
    for (const [k, v] of Object.entries(fresh)) {
      urlTable[Number(k)] = v;
    }
  }

  async function uploadSingleChunk(chunkIndex: number): Promise<void> {
    const start = chunkIndex * chunkSizeBytes;
    const end = Math.min(source.size, start + chunkSizeBytes);
    const plaintextSlice =
      source.size === 0 ? new Uint8Array(0) : await source.slice(start, end);
    const isLastChunk = chunkIndex === chunkCount - 1;

    const ciphertext = await encryptChunk({
      plaintext: plaintextSlice,
      payloadKey,
      transferUuid,
      chunkIndex,
      isLastChunk,
    });

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const uploadUrl = urlTable[chunkIndex];
      if (!uploadUrl) {
        throw new Error(`Missing presigned upload URL for chunk ${chunkIndex}.`);
      }

      try {
        const res = await fetchImpl(uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: ciphertext,
        });

        if (res.ok) {
          completedChunks += 1;
          uploadedCount += 1;
          onProgress?.({
            completedChunks,
            totalChunks: chunkCount,
            currentChunkIndex: chunkIndex,
            lastChunkIndex: chunkIndex,
          } as UploadProgressSnapshot);
          return;
        }

        if (res.status === 403 && onPresignedExpired && attempt < maxRetries) {
          await refreshUrlsOnce();
          await sleepMs(computeRetryDelayMs(attempt + 1, baseRetryDelayMs));
          continue;
        }

        if (!isRetryableHttpStatus(res.status) || attempt >= maxRetries) {
          throw new Error(
            `Encrypted chunk ${chunkIndex + 1} upload failed (HTTP ${res.status}).`,
          );
        }
      } catch (err) {
        if (attempt >= maxRetries) {
          throw err instanceof Error
            ? err
            : new Error(`Encrypted chunk ${chunkIndex + 1} upload failed.`);
        }
      }

      await sleepMs(computeRetryDelayMs(attempt + 1, baseRetryDelayMs));
    }
  }

  async function workerLoop(): Promise<void> {
    while (true) {
      const idxPos = cursor;
      cursor += 1;
      if (idxPos >= pendingIndices.length) {
        return;
      }
      await uploadSingleChunk(pendingIndices[idxPos]!);
    }
  }

  const workerCount = Math.min(safeConcurrency, pendingIndices.length);
  await Promise.all(Array.from({ length: workerCount }, () => workerLoop()));

  return { uploadedCount };
}
