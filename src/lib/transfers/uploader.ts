import {
  CHUNK_SIZE_BYTES,
  type ChunkByteSource,
  encryptChunk,
} from "@/lib/crypto";
import {
  computeBackoffDelayMs,
  DEFAULT_RESILIENT_BASE_DELAY_MS,
  DEFAULT_RESILIENT_MAX_DELAY_MS,
  DEFAULT_RESILIENT_MAX_RETRIES,
  isLikelyNetworkError,
  isRetryableHttpStatus,
  NonRetryableHttpError,
  TransferCancelledError,
  type TransferController,
  type TransferTelemetrySnapshot,
  TransferTelemetryTracker,
} from "@/lib/transfers/resilient-transfer";

export const DEFAULT_UPLOAD_CONCURRENCY = 3;
export const DEFAULT_MAX_CHUNK_RETRIES = DEFAULT_RESILIENT_MAX_RETRIES;
export const DEFAULT_BASE_RETRY_DELAY_MS = DEFAULT_RESILIENT_BASE_DELAY_MS;

export interface UploadProgressSnapshot {
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly lastChunkIndex: number;
  readonly bytesTransferred?: number;
  readonly totalBytes?: number;
  readonly telemetry?: TransferTelemetrySnapshot;
}

export interface UploadChunksParallelParams {
  readonly source: ChunkByteSource;
  readonly payloadKey: CryptoKey;
  readonly transferUuid: string;
  readonly chunkCount: number;
  readonly uploadUrls: Record<number, string> | readonly string[];
  readonly skipChunkIndices?: ReadonlySet<number>;
  readonly completedIndices?: Set<number>;
  readonly controller?: TransferController;
  readonly concurrency?: number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly chunkSizeBytes?: number;
  readonly fetchImpl?: typeof fetch;
  readonly onProgress?: (progress: UploadProgressSnapshot) => void;
  readonly onTelemetry?: (telemetry: TransferTelemetrySnapshot) => void;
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

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lazily slices, AES-256-GCM encrypts, and uploads chunks to presigned PUT URLs
 * using a bounded worker pool (`concurrency = 3`, peak ~15 MiB RAM), pause/resume/offline
 * awareness, and exponential retry/backoff.
 */
export async function uploadEncryptedChunksParallel({
  source,
  payloadKey,
  transferUuid,
  chunkCount,
  uploadUrls,
  skipChunkIndices,
  completedIndices,
  controller,
  concurrency = DEFAULT_UPLOAD_CONCURRENCY,
  maxRetries = DEFAULT_MAX_CHUNK_RETRIES,
  baseRetryDelayMs = DEFAULT_BASE_RETRY_DELAY_MS,
  chunkSizeBytes = CHUNK_SIZE_BYTES,
  fetchImpl = globalThis.fetch,
  onProgress,
  onTelemetry,
  onPresignedExpired,
}: UploadChunksParallelParams): Promise<{ uploadedCount: number }> {
  const safeConcurrency = Math.max(1, Math.min(8, Math.trunc(concurrency)));
  const urlTable: Record<number, string> = {};
  const pendingIndices: number[] = [];
  const accountedChunks = new Set<number>();
  let completedChunks = 0;
  let initialBytes = 0;

  for (let i = 0; i < chunkCount; i++) {
    const start = i * chunkSizeBytes;
    const end = Math.min(source.size, start + chunkSizeBytes);
    const sliceLen = source.size === 0 ? 0 : Math.max(0, end - start);

    if (skipChunkIndices?.has(i) || completedIndices?.has(i)) {
      accountedChunks.add(i);
      completedChunks += 1;
      initialBytes += sliceLen;
      completedIndices?.add(i);
    } else {
      const url = getUploadUrlForIndex(uploadUrls, i);
      if (!url) {
        throw new Error(`Missing presigned upload URL for chunk ${i}.`);
      }
      urlTable[i] = url;
      pendingIndices.push(i);
    }
  }

  const telemetryTracker = new TransferTelemetryTracker({
    totalBytes: source.size,
    totalChunks: chunkCount,
    initialBytes,
    initialCompletedChunks: completedChunks,
  });

  let activeRetryChunk: number | null = null;
  let activeRetryAttempt = 0;

  const emitTelemetry = () => {
    const snap = telemetryTracker.snapshot({
      paused: controller?.isPaused() ?? false,
      offline: controller?.isOffline() ?? false,
      retryingChunkIndex: activeRetryChunk,
      retryAttempt: activeRetryAttempt,
      maxRetries,
      completedChunks,
    });
    onTelemetry?.(snap);
    return snap;
  };

  const initialSnap = emitTelemetry();
  onProgress?.({
    completedChunks,
    totalChunks: chunkCount,
    lastChunkIndex: Math.max(0, completedChunks - 1),
    bytesTransferred: initialSnap.bytesTransferred,
    totalBytes: initialSnap.totalBytes,
    telemetry: initialSnap,
  });

  if (pendingIndices.length === 0) {
    return { uploadedCount: 0 };
  }

  const unsubscribeController = controller?.onStateChange(() => {
    emitTelemetry();
  });

  let cursor = 0;
  let uploadedCount = 0;
  let refreshedPromise: Promise<Record<number, string>> | null = null;

  async function refreshUrlsOnce(): Promise<void> {
    if (!onPresignedExpired) return;
    if (!refreshedPromise) {
      refreshedPromise = onPresignedExpired().finally(() => {
        refreshedPromise = null;
      });
    }
    const fresh = await refreshedPromise;
    for (const [k, v] of Object.entries(fresh)) {
      urlTable[Number(k)] = v;
    }
  }

  async function waitDelay(ms: number): Promise<void> {
    if (controller) {
      await controller.sleepOrCancel(ms);
    } else {
      await sleepMs(ms);
    }
  }

  async function uploadSingleChunk(chunkIndex: number): Promise<void> {
    await controller?.waitUntilResumed();

    const start = chunkIndex * chunkSizeBytes;
    const end = Math.min(source.size, start + chunkSizeBytes);
    const plainLen = source.size === 0 ? 0 : Math.max(0, end - start);

    const markChunkComplete = (countAsUploaded: boolean) => {
      completedIndices?.add(chunkIndex);
      if (!accountedChunks.has(chunkIndex)) {
        accountedChunks.add(chunkIndex);
        completedChunks += 1;
        if (countAsUploaded) {
          uploadedCount += 1;
        }
        telemetryTracker.recordChunk(plainLen, completedChunks);
      }
      if (activeRetryChunk === chunkIndex) {
        activeRetryChunk = null;
        activeRetryAttempt = 0;
      }
      const snap = emitTelemetry();
      onProgress?.({
        completedChunks,
        totalChunks: chunkCount,
        lastChunkIndex: chunkIndex,
        bytesTransferred: snap.bytesTransferred,
        totalBytes: snap.totalBytes,
        telemetry: snap,
      });
    };

    if (completedIndices?.has(chunkIndex)) {
      markChunkComplete(false);
      return;
    }

    const plaintextSlice =
      source.size === 0 ? new Uint8Array(0) : await source.slice(start, end);
    const isLastChunk = chunkIndex === chunkCount - 1;

    let ciphertext: Uint8Array<ArrayBuffer>;
    try {
      ciphertext = await encryptChunk({
        plaintext: plaintextSlice,
        payloadKey,
        transferUuid,
        chunkIndex,
        isLastChunk,
      });
    } finally {
      plaintextSlice.fill(0);
    }

    try {
      let attempt = 0;
      let offlineWaits = 0;
      const maxOfflineWaits = 10;

      while (attempt <= maxRetries) {
        await controller?.waitUntilResumed();

        if (completedIndices?.has(chunkIndex)) {
          markChunkComplete(false);
          return;
        }

        const uploadUrl = urlTable[chunkIndex];
        if (!uploadUrl) {
          throw new Error(`Missing presigned upload URL for chunk ${chunkIndex}.`);
        }

        try {
          const res = await fetchImpl(uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: ciphertext,
            ...(controller ? { signal: controller.getSignal() } : {}),
          });

          if (res.ok) {
            markChunkComplete(true);
            return;
          }

          if (res.status === 403 && onPresignedExpired && attempt < maxRetries) {
            telemetryTracker.markRetry();
            activeRetryChunk = chunkIndex;
            activeRetryAttempt = attempt + 1;
            emitTelemetry();
            await refreshUrlsOnce();
            if (completedIndices?.has(chunkIndex)) {
              markChunkComplete(false);
              return;
            }
            attempt += 1;
            await waitDelay(
              computeBackoffDelayMs(
                attempt,
                baseRetryDelayMs,
                DEFAULT_RESILIENT_MAX_DELAY_MS,
              ),
            );
            continue;
          }

          if (!isRetryableHttpStatus(res.status)) {
            throw new NonRetryableHttpError(
              `Encrypted chunk ${chunkIndex + 1} upload failed (HTTP ${res.status}).`,
              res.status,
            );
          }

          if (attempt >= maxRetries) {
            throw new Error(
              `Encrypted chunk ${chunkIndex + 1} upload failed (HTTP ${res.status}).`,
            );
          }
        } catch (err) {
          if (err instanceof TransferCancelledError || controller?.isCancelled()) {
            throw new TransferCancelledError();
          }
          if (err instanceof NonRetryableHttpError) {
            throw err;
          }
          if (
            controller?.isOffline() &&
            isLikelyNetworkError(err) &&
            offlineWaits < maxOfflineWaits
          ) {
            offlineWaits += 1;
            telemetryTracker.markRetry();
            activeRetryChunk = chunkIndex;
            activeRetryAttempt = attempt;
            emitTelemetry();
            await controller.waitUntilResumed();
            continue;
          }
          if (attempt >= maxRetries) {
            throw err instanceof Error
              ? err
              : new Error(`Encrypted chunk ${chunkIndex + 1} upload failed.`);
          }
        }

        attempt += 1;
        telemetryTracker.markRetry();
        activeRetryChunk = chunkIndex;
        activeRetryAttempt = attempt;
        emitTelemetry();
        await waitDelay(
          computeBackoffDelayMs(
            attempt,
            baseRetryDelayMs,
            DEFAULT_RESILIENT_MAX_DELAY_MS,
          ),
        );
      }
    } finally {
      ciphertext.fill(0);
    }
  }

  async function workerLoop(): Promise<void> {
    while (true) {
      await controller?.waitUntilResumed();
      const idxPos = cursor;
      cursor += 1;
      if (idxPos >= pendingIndices.length) {
        return;
      }
      await uploadSingleChunk(pendingIndices[idxPos]!);
    }
  }

  try {
    const workerCount = Math.min(safeConcurrency, pendingIndices.length);
    await Promise.all(Array.from({ length: workerCount }, () => workerLoop()));
    return { uploadedCount };
  } finally {
    unsubscribeController?.();
  }
}
