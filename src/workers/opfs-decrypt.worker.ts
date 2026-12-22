import { decryptChunk, deriveTransferKeys } from "@/lib/crypto";
import {
  computeBackoffDelayMs,
  DEFAULT_RESILIENT_BASE_DELAY_MS,
  DEFAULT_RESILIENT_MAX_DELAY_MS,
  DEFAULT_RESILIENT_MAX_RETRIES,
  isRetryableHttpStatus,
  NonRetryableHttpError,
} from "@/lib/transfers/resilient-transfer";

export interface OpfsDecryptRequest {
  readonly type: "decrypt";
  readonly transferUuid: string;
  readonly mtkBuffer: ArrayBuffer;
  readonly pinKeyBuffer: ArrayBuffer | null;
  readonly serverKeyShareBuffer: ArrayBuffer | null;
  readonly downloadUrls: readonly string[];
  readonly expectedChunkCount: number;
  readonly tempFilename: string;
  readonly concurrency?: number;
}

export interface OpfsWipeRequest {
  readonly type: "wipe";
  readonly tempFilename: string;
}

export type OpfsWorkerRequest = OpfsDecryptRequest | OpfsWipeRequest;

export type OpfsWorkerResponse =
  | {
      readonly type: "progress";
      readonly completedChunks: number;
      readonly totalChunks: number;
      /** Plaintext bytes newly decrypted in this update (0 for retry notices). */
      readonly bytesDecrypted: number;
      readonly retryingChunkIndex?: number | null;
      readonly retryAttempt?: number;
      readonly maxRetries?: number;
    }
  | {
      readonly type: "complete";
      readonly tempFilename: string;
      readonly totalBytesWritten: number;
    }
  | {
      readonly type: "wiped";
      readonly tempFilename: string;
    }
  | {
      readonly type: "error";
      readonly message: string;
    };

interface SyncAccessHandle {
  write(data: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  flush(): void;
  close(): void;
  truncate(newSize: number): void;
}

interface WorkerFileHandle extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
}

const workerScope = globalThis as unknown as {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<OpfsWorkerRequest>) => void,
  ) => void;
  postMessage: (message: OpfsWorkerResponse) => void;
};

const OPFS_TEMP_FILENAME_RE = /^gw-tmp-[A-Za-z0-9._-]{1,120}$/;
const OPFS_FETCH_TIMEOUT_MS = 60_000;

function assertValidTempFilename(tempFilename: string): void {
  if (
    typeof tempFilename !== "string" ||
    !OPFS_TEMP_FILENAME_RE.test(tempFilename) ||
    tempFilename.includes("..")
  ) {
    throw new Error("Invalid OPFS temporary filename.");
  }
}

async function handleWipe(tempFilename: string): Promise<void> {
  assertValidTempFilename(tempFilename);
  const root = await navigator.storage.getDirectory();
  try {
    const fileHandle = (await root.getFileHandle(
      tempFilename,
    )) as WorkerFileHandle;
    const syncHandle = await fileHandle.createSyncAccessHandle();
    try {
      syncHandle.truncate(0);
      syncHandle.flush();
    } finally {
      syncHandle.close();
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name !== "NotFoundError") {
      // Proceed to removeEntry attempt even if truncate/handle failed.
    }
  }

  try {
    await root.removeEntry(tempFilename);
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name !== "NotFoundError") {
      throw err instanceof Error
        ? err
        : new Error("Failed to remove temporary OPFS file.");
    }
  }

  workerScope.postMessage({ type: "wiped", tempFilename });
}

async function handleDecryptToOpfs(req: OpfsDecryptRequest): Promise<void> {
  assertValidTempFilename(req.tempFilename);
  if (
    !Number.isInteger(req.expectedChunkCount) ||
    req.expectedChunkCount < 1 ||
    !Array.isArray(req.downloadUrls) ||
    req.downloadUrls.length !== req.expectedChunkCount
  ) {
    throw new Error(
      "Invalid OPFS decrypt request: expectedChunkCount must match downloadUrls length (>= 1).",
    );
  }

  const mtk = new Uint8Array(req.mtkBuffer);
  const pinKey = req.pinKeyBuffer ? new Uint8Array(req.pinKeyBuffer) : undefined;
  const serverKeyShare = req.serverKeyShareBuffer
    ? new Uint8Array(req.serverKeyShareBuffer)
    : undefined;

  let payloadKey: CryptoKey;
  try {
    const keys = await deriveTransferKeys(
      mtk,
      req.transferUuid,
      pinKey,
      serverKeyShare,
    );
    payloadKey = keys.payloadKey;
  } finally {
    mtk.fill(0);
    if (pinKey) pinKey.fill(0);
    if (serverKeyShare) serverKeyShare.fill(0);
  }

  const root = await navigator.storage.getDirectory();
  const fileHandle = (await root.getFileHandle(req.tempFilename, {
    create: true,
  })) as WorkerFileHandle;
  const syncHandle = await fileHandle.createSyncAccessHandle();
  syncHandle.truncate(0);

  const totalChunks = req.expectedChunkCount;
  const concurrency = Math.max(
    1,
    Math.min(4, Math.trunc(req.concurrency ?? 3)),
  );
  let writeOffset = 0;
  let completedChunksCount = 0;

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });

  const fetchWithBackoff = async (
    url: string,
    chunkIndex: number,
  ): Promise<Uint8Array> => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= DEFAULT_RESILIENT_MAX_RETRIES; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), OPFS_FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (res.ok) {
          return new Uint8Array(await res.arrayBuffer());
        }
        if (!isRetryableHttpStatus(res.status)) {
          throw new NonRetryableHttpError(
            `Failed to download chunk ${chunkIndex + 1} (HTTP ${res.status}).`,
            res.status,
          );
        }
        const err = new Error(
          `Failed to download chunk ${chunkIndex + 1} (HTTP ${res.status}).`,
        );
        if (attempt >= DEFAULT_RESILIENT_MAX_RETRIES) {
          throw err;
        }
        lastError = err;
      } catch (err) {
        if (err instanceof NonRetryableHttpError) {
          throw err;
        }
        lastError = err;
        if (attempt >= DEFAULT_RESILIENT_MAX_RETRIES) {
          throw err;
        }
      } finally {
        clearTimeout(timeoutId);
      }

      const retryAttempt = attempt + 1;
      workerScope.postMessage({
        type: "progress",
        completedChunks: completedChunksCount,
        totalChunks,
        bytesDecrypted: 0,
        retryingChunkIndex: chunkIndex,
        retryAttempt,
        maxRetries: DEFAULT_RESILIENT_MAX_RETRIES,
      });

      const delayMs = computeBackoffDelayMs(
        retryAttempt,
        DEFAULT_RESILIENT_BASE_DELAY_MS,
        DEFAULT_RESILIENT_MAX_DELAY_MS,
      );
      await sleep(delayMs);
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to download chunk ${chunkIndex + 1}.`);
  };

  try {
    for (let batchStart = 0; batchStart < totalChunks; batchStart += concurrency) {
      const batchEnd = Math.min(totalChunks, batchStart + concurrency);
      let cipherBatch: Uint8Array[] = [];
      try {
        cipherBatch = await Promise.all(
          Array.from({ length: batchEnd - batchStart }, async (_, idxOffset) => {
            const chunkIndex = batchStart + idxOffset;
            const url = req.downloadUrls[chunkIndex];
            if (!url) {
              throw new Error(`Missing download URL for chunk ${chunkIndex}.`);
            }
            return fetchWithBackoff(url, chunkIndex);
          }),
        );

        for (let i = 0; i < cipherBatch.length; i++) {
          const chunkIndex = batchStart + i;
          const encryptedChunk = cipherBatch[i]!;
          let plaintext: Uint8Array;
          try {
            plaintext = await decryptChunk({
              ciphertext: encryptedChunk,
              payloadKey,
              transferUuid: req.transferUuid,
              chunkIndex,
              isLastChunk: chunkIndex === totalChunks - 1,
            });
          } finally {
            encryptedChunk.fill(0);
          }

          const bytesDecrypted = plaintext.byteLength;
          try {
            const written = syncHandle.write(plaintext, { at: writeOffset });
            if (written !== bytesDecrypted) {
              throw new Error(
                `Partial OPFS write detected (wrote ${written} of ${bytesDecrypted} bytes).`,
              );
            }
            writeOffset += bytesDecrypted;
          } finally {
            plaintext.fill(0);
          }

          completedChunksCount = chunkIndex + 1;
          workerScope.postMessage({
            type: "progress",
            completedChunks: completedChunksCount,
            totalChunks,
            bytesDecrypted,
          });
        }
      } finally {
        for (const buf of cipherBatch) {
          buf.fill(0);
        }
      }
    }

    syncHandle.flush();
    syncHandle.close();

    workerScope.postMessage({
      type: "complete",
      tempFilename: req.tempFilename,
      totalBytesWritten: writeOffset,
    });
  } catch (err) {
    try {
      syncHandle.truncate(0);
      syncHandle.flush();
      syncHandle.close();
    } catch {
      // ignore handle close error
    }
    try {
      await root.removeEntry(req.tempFilename);
    } catch {
      // ignore removal error
    }
    throw err;
  }
}

workerScope.addEventListener("message", (event: MessageEvent<OpfsWorkerRequest>) => {
  const payload = event.data;
  if (payload.type === "wipe") {
    void handleWipe(payload.tempFilename).catch((err) => {
      workerScope.postMessage({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to wipe OPFS file.",
      });
    });
    return;
  }

  void handleDecryptToOpfs(payload).catch((err) => {
    workerScope.postMessage({
      type: "error",
      message:
        err instanceof Error
          ? err.message
          : "Streaming decryption failed in OPFS worker.",
    });
  });
});
