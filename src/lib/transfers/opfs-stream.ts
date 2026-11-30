import type { OpfsWorkerRequest, OpfsWorkerResponse } from "@/workers/opfs-decrypt.worker";

export const OPFS_TEMP_PREFIX = "gw-tmp-";
export const OPFS_STREAMING_THRESHOLD_BYTES = 50 * 1024 * 1024; // 50 MiB
export const RAM_FALLBACK_MAX_BYTES = 250 * 1024 * 1024; // 250 MiB

export type DownloadStrategy = "ram" | "opfs" | "ram_with_warning";

/**
 * Selects optimal cross-browser decryption strategy:
 * - Secrets and `< 50 MiB` transfers stay in RAM for instant in-memory inspection.
 * - `>= 50 MiB` files use universal Dedicated-Worker OPFS + `FileSystemSyncAccessHandle` when available.
 * - Restricted modes (e.g. Safari Private Browsing) gracefully fall back to RAM with a size warning > 250 MiB.
 */
export function resolveDownloadStrategy(params: {
  totalSizeBytes: number;
  opfsAvailable: boolean;
  isSecret: boolean;
}): DownloadStrategy {
  if (params.isSecret || params.totalSizeBytes < OPFS_STREAMING_THRESHOLD_BYTES) {
    return "ram";
  }
  if (params.opfsAvailable) {
    return "opfs";
  }
  return params.totalSizeBytes > RAM_FALLBACK_MAX_BYTES
    ? "ram_with_warning"
    : "ram";
}

/**
 * Safely probes whether OPFS and Web Workers are usable in the current browser session
 * (gracefully returning `false` in Safari Private Browsing or locked-down contexts).
 */
export async function probeOpfsAvailability(): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    typeof Worker === "undefined" ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== "function"
  ) {
    return false;
  }

  try {
    const root = await navigator.storage.getDirectory();
    const probeName = `${OPFS_TEMP_PREFIX}probe-${Math.random().toString(36).slice(2, 10)}`;
    await root.getFileHandle(probeName, { create: true });
    await root.removeEntry(probeName);
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes any stale `gw-tmp-*` OPFS temp files left behind by crashed or force-closed tabs.
 */
export async function sweepStaleOpfsTempFiles(): Promise<number> {
  if (
    typeof window === "undefined" ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== "function"
  ) {
    return 0;
  }

  try {
    const root = (await navigator.storage.getDirectory()) as FileSystemDirectoryHandle & {
      keys?: () => AsyncIterableIterator<string>;
    };
    if (typeof root.keys !== "function") {
      return 0;
    }

    const staleNames: string[] = [];
    for await (const entryName of root.keys()) {
      if (entryName.startsWith(OPFS_TEMP_PREFIX)) {
        staleNames.push(entryName);
      }
    }

    let removed = 0;
    for (const name of staleNames) {
      try {
        await root.removeEntry(name);
        removed += 1;
      } catch {
        // ignore concurrent lock
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

/**
 * Best-effort main-thread OPFS entry deletion for synchronous `pagehide` handlers.
 */
export function removeOpfsTempFileMainThread(tempFilename: string): void {
  if (
    typeof navigator === "undefined" ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== "function"
  ) {
    return;
  }

  void navigator.storage
    .getDirectory()
    .then((root) => root.removeEntry(tempFilename))
    .catch(() => undefined);
}

/**
 * Performs worker-side `SyncAccessHandle.truncate(0)` shredding + `removeEntry()` cleanup.
 */
export async function wipeOpfsTempFileInWorker(
  tempFilename: string,
): Promise<void> {
  if (typeof Worker === "undefined") {
    removeOpfsTempFileMainThread(tempFilename);
    return;
  }

  await new Promise<void>((resolve) => {
    const worker = new Worker(
      new URL("../../workers/opfs-decrypt.worker.ts", import.meta.url),
      { type: "module" },
    );

    const done = () => {
      worker.terminate();
      resolve();
    };

    worker.onmessage = () => done();
    worker.onerror = () => {
      removeOpfsTempFileMainThread(tempFilename);
      done();
    };

    const req: OpfsWorkerRequest = { type: "wipe", tempFilename };
    worker.postMessage(req);
  });
}

function cloneToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface OpfsDecryptProgress {
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly bytesDecrypted: number;
  readonly retryingChunkIndex?: number | null;
  readonly retryAttempt?: number;
  readonly maxRetries?: number;
}

/**
 * Streams encrypted chunks in a Dedicated Web Worker via OPFS `FileSystemSyncAccessHandle`,
 * keeping peak browser RAM flat (~25 MiB) across all major desktop & mobile browsers.
 */
export async function streamDecryptToOpfs(params: {
  transferUuid: string;
  mtk: Uint8Array;
  pinKey?: Uint8Array | null;
  serverKeyShare?: Uint8Array | null;
  downloadUrls: readonly string[];
  expectedChunkCount: number;
  onProgress?: (info: OpfsDecryptProgress) => void;
}): Promise<{ tempFilename: string; file: File }> {
  const tempFilename = `${OPFS_TEMP_PREFIX}${params.transferUuid}-${Date.now()}`;

  const worker = new Worker(
    new URL("../../workers/opfs-decrypt.worker.ts", import.meta.url),
    { type: "module" },
  );

  const mtkBuffer = cloneToArrayBuffer(params.mtk);
  const pinKeyBuffer = params.pinKey ? cloneToArrayBuffer(params.pinKey) : null;
  const serverKeyShareBuffer = params.serverKeyShare
    ? cloneToArrayBuffer(params.serverKeyShare)
    : null;

  const transferables: ArrayBuffer[] = [mtkBuffer];
  if (pinKeyBuffer) transferables.push(pinKeyBuffer);
  if (serverKeyShareBuffer) transferables.push(serverKeyShareBuffer);

  await new Promise<void>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<OpfsWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === "progress") {
        params.onProgress?.({
          completedChunks: msg.completedChunks,
          totalChunks: msg.totalChunks,
          bytesDecrypted: msg.bytesDecrypted,
          retryingChunkIndex: msg.retryingChunkIndex ?? null,
          retryAttempt: msg.retryAttempt,
          maxRetries: msg.maxRetries,
        });
        return;
      }
      if (msg.type === "complete") {
        worker.terminate();
        resolve();
        return;
      }
      if (msg.type === "error") {
        worker.terminate();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "OPFS worker encountered an unexpected error."));
    };

    const req: OpfsWorkerRequest = {
      type: "decrypt",
      transferUuid: params.transferUuid,
      mtkBuffer,
      pinKeyBuffer,
      serverKeyShareBuffer,
      downloadUrls: params.downloadUrls,
      expectedChunkCount: params.expectedChunkCount,
      tempFilename,
      concurrency: 3,
    };

    worker.postMessage(req, transferables);
  });

  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle(tempFilename);
  const file = await handle.getFile();

  return { tempFilename, file };
}
