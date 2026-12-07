import { formatBytes } from "@/lib/transfers/format";

export const DEFAULT_RESILIENT_MAX_RETRIES = 4;
export const DEFAULT_RESILIENT_BASE_DELAY_MS = 300;
export const DEFAULT_RESILIENT_MAX_DELAY_MS = 4000;
export const SLOW_NETWORK_BYTES_PER_SEC = 200 * 1024; // 200 KiB/s

export class TransferCancelledError extends Error {
  constructor(message = "Transfer was canceled.") {
    super(message);
    this.name = "TransferCancelledError";
  }
}

export class NonRetryableHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "NonRetryableHttpError";
    this.status = status;
  }
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function computeBackoffDelayMs(
  attempt: number,
  baseDelayMs = DEFAULT_RESILIENT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_RESILIENT_MAX_DELAY_MS,
  jitterFn: () => number = Math.random,
): number {
  if (baseDelayMs <= 0) return 0;
  const exp = baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const capped = Math.min(maxDelayMs, exp);
  const jitterSpan = Math.max(10, Math.round(capped * 0.2));
  const jitter = Math.floor(Math.max(0, Math.min(1, jitterFn())) * jitterSpan);
  return Math.min(maxDelayMs + jitterSpan, capped + jitter);
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (err instanceof TransferCancelledError) return false;
  if (!(err instanceof Error)) return false;
  if (err.name === "TypeError" || err.name === "AbortError") {
    return true;
  }
  return /failed to (fetch|download|upload)|load failed|network|timeout|timed out|offline|connection|reset|econn|socket|interrupted/i.test(
    err.message,
  );
}

export interface TransferTelemetrySnapshot {
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
  readonly etaSeconds: number | null;
  readonly isSlowNetwork: boolean;
  readonly paused: boolean;
  readonly offline: boolean;
  readonly retryingChunkIndex: number | null;
  readonly retryAttempt: number;
  readonly maxRetries: number;
}

interface TelemetrySample {
  readonly timestampMs: number;
  readonly bytes: number;
}

/**
 * Rolling-window throughput and ETA tracker for chunked encrypted uploads and downloads.
 */
export class TransferTelemetryTracker {
  private readonly totalBytes: number;
  private readonly totalChunks: number;
  private readonly nowFn: () => number;
  private readonly startedAtMs: number;
  private readonly samples: TelemetrySample[] = [];
  private bytesTransferred = 0;
  private completedChunks = 0;
  private sawRetry = false;

  constructor(params: {
    totalBytes: number;
    totalChunks: number;
    initialBytes?: number;
    initialCompletedChunks?: number;
    nowFn?: () => number;
  }) {
    this.totalBytes = Math.max(0, params.totalBytes);
    this.totalChunks = Math.max(1, params.totalChunks);
    this.nowFn = params.nowFn ?? Date.now;
    this.startedAtMs = this.nowFn();
    this.bytesTransferred = Math.max(0, params.initialBytes ?? 0);
    this.completedChunks = Math.max(0, params.initialCompletedChunks ?? 0);
  }

  recordChunk(bytesDelta: number, completedChunks?: number): void {
    const now = this.nowFn();
    const safeDelta = Math.max(0, bytesDelta);
    this.bytesTransferred = Math.min(
      Math.max(this.bytesTransferred + safeDelta, 0),
      Math.max(this.totalBytes, this.bytesTransferred + safeDelta),
    );
    if (completedChunks !== undefined) {
      this.completedChunks = Math.max(0, Math.min(this.totalChunks, completedChunks));
    } else {
      this.completedChunks = Math.min(this.totalChunks, this.completedChunks + 1);
    }

    this.samples.push({ timestampMs: now, bytes: safeDelta });
    const cutoff = now - 10_000;
    while (this.samples.length > 6 || (this.samples.length > 2 && this.samples[0]!.timestampMs < cutoff)) {
      this.samples.shift();
    }
  }

  markRetry(): void {
    this.sawRetry = true;
  }

  snapshot(overrides?: {
    paused?: boolean;
    offline?: boolean;
    retryingChunkIndex?: number | null;
    retryAttempt?: number;
    maxRetries?: number;
    completedChunks?: number;
  }): TransferTelemetrySnapshot {
    const now = this.nowFn();
    const effectiveCompleted =
      overrides?.completedChunks !== undefined
        ? Math.max(0, Math.min(this.totalChunks, overrides.completedChunks))
        : this.completedChunks;

    let bytesPerSecond = 0;
    if (this.samples.length > 0) {
      const oldestTs =
        this.samples.length >= 2
          ? this.samples[0]!.timestampMs
          : this.startedAtMs;
      const elapsedMs = Math.max(250, now - oldestTs);
      let windowBytes = 0;
      for (const s of this.samples) {
        windowBytes += s.bytes;
      }
      bytesPerSecond = Math.round((windowBytes * 1000) / elapsedMs);
    }

    const remainingBytes = Math.max(0, this.totalBytes - this.bytesTransferred);
    const etaSeconds =
      bytesPerSecond > 0 && remainingBytes > 0
        ? Math.max(1, Math.ceil(remainingBytes / bytesPerSecond))
        : remainingBytes === 0 && effectiveCompleted >= this.totalChunks
          ? 0
          : null;

    const totalElapsedMs = now - this.startedAtMs;
    const isSlowNetwork =
      this.sawRetry ||
      (totalElapsedMs >= 1500 &&
        bytesPerSecond > 0 &&
        bytesPerSecond < SLOW_NETWORK_BYTES_PER_SEC);

    return {
      completedChunks: effectiveCompleted,
      totalChunks: this.totalChunks,
      bytesTransferred: this.bytesTransferred,
      totalBytes: this.totalBytes,
      bytesPerSecond,
      etaSeconds,
      isSlowNetwork,
      paused: Boolean(overrides?.paused),
      offline: Boolean(overrides?.offline),
      retryingChunkIndex: overrides?.retryingChunkIndex ?? null,
      retryAttempt: overrides?.retryAttempt ?? 0,
      maxRetries: overrides?.maxRetries ?? DEFAULT_RESILIENT_MAX_RETRIES,
    };
  }
}

export function formatTransferSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return "";
  }
  return `${formatBytes(Math.round(bytesPerSecond))}/s`;
}

export function formatEtaSeconds(etaSeconds: number | null): string {
  if (etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds <= 0) {
    return "";
  }
  if (etaSeconds < 1) {
    return "< 1s left";
  }
  const rounded = Math.ceil(etaSeconds);
  if (rounded < 60) {
    return `~${rounded}s left`;
  }
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins < 60) {
    return secs > 0 ? `~${mins}m ${secs}s left` : `~${mins}m left`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `~${hours}h ${remMins}m left` : `~${hours}h left`;
}

export function formatTelemetryDetail(
  snapshot: TransferTelemetrySnapshot,
): string {
  const parts: string[] = [
    `Part ${snapshot.completedChunks} of ${snapshot.totalChunks}`,
  ];
  const speed = formatTransferSpeed(snapshot.bytesPerSecond);
  if (speed && !snapshot.paused && !snapshot.offline) {
    parts.push(speed);
  }
  const eta = formatEtaSeconds(snapshot.etaSeconds);
  if (eta && !snapshot.paused && !snapshot.offline) {
    parts.push(eta);
  }
  return parts.join(" · ");
}

/**
 * Pause/resume/cancel & offline-recovery controller safe for main thread, Workers, and Node tests.
 */
export class TransferController {
  private readonly abortController = new AbortController();
  private paused = false;
  private offline = false;
  private cancelled = false;
  private readonly waiters = new Set<() => void>();
  private readonly stateListeners = new Set<() => void>();
  private readonly cleanupWindowListeners: (() => void) | null = null;

  constructor(options?: { attachWindowListeners?: boolean }) {
    if (
      options?.attachWindowListeners &&
      typeof window !== "undefined" &&
      typeof navigator !== "undefined"
    ) {
      this.offline = navigator.onLine === false;
      const onOffline = () => this.setOffline(true);
      const onOnline = () => this.setOffline(false);
      window.addEventListener("offline", onOffline);
      window.addEventListener("online", onOnline);
      this.cleanupWindowListeners = () => {
        window.removeEventListener("offline", onOffline);
        window.removeEventListener("online", onOnline);
      };
    }
  }

  private notify(): void {
    for (const listener of this.stateListeners) {
      listener();
    }
    if (!this.paused && !this.offline) {
      for (const resolve of this.waiters) {
        resolve();
      }
      this.waiters.clear();
    }
  }

  onStateChange(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  isPaused(): boolean {
    return this.paused;
  }

  isOffline(): boolean {
    return this.offline;
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  getSignal(): AbortSignal {
    return this.abortController.signal;
  }

  pause(): void {
    if (this.cancelled || this.paused) return;
    this.paused = true;
    this.notify();
  }

  resume(): void {
    if (this.cancelled || !this.paused) return;
    this.paused = false;
    this.notify();
  }

  setOffline(offline: boolean): void {
    if (this.cancelled || this.offline === offline) return;
    this.offline = offline;
    this.notify();
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.abortController.abort(new TransferCancelledError());
    for (const resolve of this.waiters) {
      resolve();
    }
    this.waiters.clear();
    this.notify();
  }

  dispose(): void {
    this.cleanupWindowListeners?.();
    this.stateListeners.clear();
    this.waiters.clear();
  }

  async waitUntilResumed(): Promise<void> {
    if (this.cancelled) {
      throw new TransferCancelledError();
    }
    if (!this.paused && !this.offline) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.add(resolve);
    });
    if (this.cancelled) {
      throw new TransferCancelledError();
    }
  }

  async sleepOrCancel(ms: number): Promise<void> {
    if (this.cancelled) {
      throw new TransferCancelledError();
    }
    if (ms <= 0) return;

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        unsubscribe();
        resolve();
      }, ms);
      const unsubscribe = this.onStateChange(() => {
        if (this.cancelled) {
          clearTimeout(timer);
          unsubscribe();
          resolve();
        }
      });
    });

    if (this.cancelled) {
      throw new TransferCancelledError();
    }
  }
}

export async function fetchChunkWithRetry(params: {
  url: string;
  chunkIndex: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  controller?: TransferController;
  fetchImpl?: typeof fetch;
  onRetry?: (attempt: number, maxRetries: number) => void;
}): Promise<Uint8Array<ArrayBuffer>> {
  const maxRetries = params.maxRetries ?? DEFAULT_RESILIENT_MAX_RETRIES;
  const baseDelayMs = params.baseDelayMs ?? DEFAULT_RESILIENT_BASE_DELAY_MS;
  const maxDelayMs = params.maxDelayMs ?? DEFAULT_RESILIENT_MAX_DELAY_MS;
  const fetchFn = params.fetchImpl ?? globalThis.fetch;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await params.controller?.waitUntilResumed();

    try {
      const res = await fetchFn(
        params.url,
        params.controller ? { signal: params.controller.getSignal() } : undefined,
      );
      if (res.ok) {
        return new Uint8Array(await res.arrayBuffer());
      }

      if (!isRetryableHttpStatus(res.status)) {
        throw new NonRetryableHttpError(
          `Failed to download encrypted part ${params.chunkIndex + 1} (HTTP ${res.status}).`,
          res.status,
        );
      }

      if (attempt >= maxRetries) {
        throw new Error(
          `Failed to download encrypted part ${params.chunkIndex + 1} (HTTP ${res.status}).`,
        );
      }
    } catch (err) {
      if (err instanceof TransferCancelledError || params.controller?.isCancelled()) {
        throw new TransferCancelledError();
      }
      if (err instanceof NonRetryableHttpError) {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err instanceof Error
          ? err
          : new Error(
              `Network interrupted while downloading part ${params.chunkIndex + 1}.`,
            );
      }
    }

    const nextAttempt = attempt + 1;
    params.onRetry?.(nextAttempt, maxRetries);
    const delayMs = computeBackoffDelayMs(nextAttempt, baseDelayMs, maxDelayMs);
    if (params.controller) {
      await params.controller.sleepOrCancel(delayMs);
    } else if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error(
    `Failed to download encrypted part ${params.chunkIndex + 1}.`,
  );
}
