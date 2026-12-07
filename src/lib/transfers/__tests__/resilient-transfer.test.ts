import { describe, expect, it } from "vitest";
import {
  computeBackoffDelayMs,
  DEFAULT_RESILIENT_MAX_RETRIES,
  fetchChunkWithRetry,
  formatEtaSeconds,
  formatTelemetryDetail,
  formatTransferSpeed,
  isLikelyNetworkError,
  isRetryableHttpStatus,
  NonRetryableHttpError,
  TransferCancelledError,
  TransferController,
  TransferTelemetryTracker,
} from "@/lib/transfers/resilient-transfer";

describe("Resilient Transfer Helpers & State Machine", () => {
  it("computes bounded jittered exponential backoff and classifies retryable statuses/errors", () => {
    expect(isRetryableHttpStatus(408)).toBe(true);
    expect(isRetryableHttpStatus(429)).toBe(true);
    expect(isRetryableHttpStatus(500)).toBe(true);
    expect(isRetryableHttpStatus(503)).toBe(true);
    expect(isRetryableHttpStatus(400)).toBe(false);
    expect(isRetryableHttpStatus(403)).toBe(false);
    expect(isRetryableHttpStatus(404)).toBe(false);

    expect(computeBackoffDelayMs(1, 0, 1000, () => 0.5)).toBe(0);
    expect(computeBackoffDelayMs(1, 300, 4000, () => 0)).toBe(300);
    expect(computeBackoffDelayMs(2, 300, 4000, () => 0)).toBe(600);
    expect(computeBackoffDelayMs(4, 300, 1000, () => 0)).toBe(1000);
    expect(computeBackoffDelayMs(4, 300, 1000, () => 1)).toBe(1200);

    expect(isLikelyNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(
      isLikelyNetworkError(new Error("Failed to download chunk 2 (HTTP 503).")),
    ).toBe(true);
    expect(
      isLikelyNetworkError(new Error("OperationError: GCM authentication failed")),
    ).toBe(false);
    expect(isLikelyNetworkError(new TransferCancelledError())).toBe(false);
  });

  it("tracks rolling throughput speed, ETA, and slow-network status", () => {
    let fakeNowMs = 1_000;
    const tracker = new TransferTelemetryTracker({
      totalBytes: 10 * 1024 * 1024,
      totalChunks: 4,
      nowFn: () => fakeNowMs,
    });

    fakeNowMs = 6_000; // 5s elapsed -> 2.5 MiB transferred -> 512 KiB/s
    tracker.recordChunk(2.5 * 1024 * 1024, 1);
    const snap1 = tracker.snapshot({ paused: false, offline: false });

    expect(snap1.completedChunks).toBe(1);
    expect(snap1.totalChunks).toBe(4);
    expect(snap1.bytesTransferred).toBe(2.5 * 1024 * 1024);
    expect(snap1.bytesPerSecond).toBeGreaterThan(500 * 1024);
    expect(snap1.isSlowNetwork).toBe(false);
    expect(snap1.etaSeconds).toBe(15);

    expect(formatTransferSpeed(snap1.bytesPerSecond)).toContain("/s");
    expect(formatEtaSeconds(15)).toBe("~15s left");
    expect(formatEtaSeconds(125)).toBe("~2m 5s left");
    expect(formatTelemetryDetail(snap1)).toContain("Part 1 of 4");

    // Simulate stalled speed (< 200 KiB/s) + retry flagging slow network
    fakeNowMs = 100_000;
    tracker.recordChunk(1024, 2);
    tracker.markRetry();
    const snapSlow = tracker.snapshot();
    expect(snapSlow.isSlowNetwork).toBe(true);
  });

  it("supports pause, resume, offline wait, and cancellation in TransferController", async () => {
    const controller = new TransferController({ attachWindowListeners: false });
    const events: string[] = [];
    const unsubscribe = controller.onStateChange(() => {
      events.push(
        `p:${controller.isPaused() ? 1 : 0},o:${controller.isOffline() ? 1 : 0},c:${controller.isCancelled() ? 1 : 0}`,
      );
    });

    controller.pause();
    expect(controller.isPaused()).toBe(true);

    let resumed = false;
    const waiter = controller.waitUntilResumed().then(() => {
      resumed = true;
    });
    await new Promise((r) => setTimeout(r, 15));
    expect(resumed).toBe(false);

    controller.setOffline(true);
    controller.resume();
    await new Promise((r) => setTimeout(r, 15));
    // Still waiting because offline is true
    expect(resumed).toBe(false);

    controller.setOffline(false);
    await waiter;
    expect(resumed).toBe(true);

    controller.pause();
    const cancelWait = controller.waitUntilResumed();
    controller.cancel();
    await expect(cancelWait).rejects.toBeInstanceOf(TransferCancelledError);
    expect(events.length).toBeGreaterThanOrEqual(4);

    unsubscribe();
    controller.dispose();
  });

  it("retries transient chunk GET failures in fetchChunkWithRetry and notifies onRetry", async () => {
    const retryCalls: Array<{ attempt: number; maxRetries: number }> = [];
    let attempts = 0;
    const bytesOut = new Uint8Array([10, 20, 30, 40]);

    const mockFetch: typeof fetch = async () => {
      attempts += 1;
      if (attempts <= 2) {
        return new Response(null, { status: 503 });
      }
      return new Response(bytesOut, { status: 200 });
    };

    const result = await fetchChunkWithRetry({
      url: "https://storage.local/chunk-0",
      chunkIndex: 0,
      maxRetries: DEFAULT_RESILIENT_MAX_RETRIES,
      baseDelayMs: 1,
      maxDelayMs: 2,
      fetchImpl: mockFetch,
      onRetry: (attempt, maxRetries) => {
        retryCalls.push({ attempt, maxRetries });
      },
    });

    expect(Array.from(result)).toEqual([10, 20, 30, 40]);
    expect(retryCalls).toEqual([
      { attempt: 1, maxRetries: DEFAULT_RESILIENT_MAX_RETRIES },
      { attempt: 2, maxRetries: DEFAULT_RESILIENT_MAX_RETRIES },
    ]);
  });

  it("fails immediately on non-retryable HTTP 4xx statuses without exponential backoff retries", async () => {
    let attempts = 0;
    const onRetry = () => {
      throw new Error("onRetry must not be called for HTTP 403");
    };

    await expect(
      fetchChunkWithRetry({
        url: "https://storage.local/forbidden",
        chunkIndex: 0,
        maxRetries: DEFAULT_RESILIENT_MAX_RETRIES,
        baseDelayMs: 500,
        maxDelayMs: 4000,
        fetchImpl: async () => {
          attempts += 1;
          return new Response(null, { status: 403 });
        },
        onRetry,
      }),
    ).rejects.toBeInstanceOf(NonRetryableHttpError);
    expect(attempts).toBe(1);
  });
});
