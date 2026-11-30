import { describe, expect, it } from "vitest";
import {
  deriveTransferKeys,
  fromBytes,
  generateMasterTransferKey,
} from "@/lib/crypto";
import { TransferController } from "@/lib/transfers/resilient-transfer";
import { uploadEncryptedChunksParallel } from "@/lib/transfers/uploader";

const TRANSFER_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("Bounded Parallel Chunk Uploader & Retry/Resume", () => {
  it("caps in-flight uploads to concurrency and skips already-uploaded indices", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const chunkSizeBytes = 1024;
    const chunkCount = 6;
    const payload = new Uint8Array(chunkSizeBytes * chunkCount - 100);
    payload.fill(0x42);

    const urls: Record<number, string> = {};
    for (let i = 0; i < chunkCount; i++) {
      urls[i] = `https://storage.local/chunk-${i}`;
    }

    let inFlight = 0;
    let maxInFlight = 0;
    const putIndices: number[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      const match = /chunk-(\d+)$/.exec(url);
      const idx = Number(match?.[1] ?? -1);

      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      putIndices.push(idx);
      inFlight -= 1;

      return new Response(null, { status: 200 });
    };

    const result = await uploadEncryptedChunksParallel({
      source: fromBytes(payload),
      payloadKey,
      transferUuid: TRANSFER_UUID,
      chunkCount,
      chunkSizeBytes,
      uploadUrls: urls,
      skipChunkIndices: new Set([0, 2]),
      concurrency: 2,
      baseRetryDelayMs: 0,
      fetchImpl: mockFetch,
    });

    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(result.uploadedCount).toBe(4);
    expect(putIndices.sort((a, b) => a - b)).toEqual([1, 3, 4, 5]);
  });

  it("retries transient 503/network failures and fails cleanly once retries exhaust", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const payload = new Uint8Array(64);

    let attempts = 0;
    const flakyFetch: typeof fetch = async () => {
      attempts += 1;
      if (attempts < 3) {
        return new Response(null, { status: 503 });
      }
      return new Response(null, { status: 200 });
    };

    const res = await uploadEncryptedChunksParallel({
      source: fromBytes(payload),
      payloadKey,
      transferUuid: TRANSFER_UUID,
      chunkCount: 1,
      uploadUrls: ["https://storage.local/chunk-0"],
      maxRetries: 3,
      baseRetryDelayMs: 1,
      fetchImpl: flakyFetch,
    });
    expect(res.uploadedCount).toBe(1);
    expect(attempts).toBe(3);

    const alwaysFailFetch: typeof fetch = async () => {
      throw new Error("Network disconnected");
    };

    await expect(
      uploadEncryptedChunksParallel({
        source: fromBytes(payload),
        payloadKey,
        transferUuid: TRANSFER_UUID,
        chunkCount: 1,
        uploadUrls: ["https://storage.local/chunk-0"],
        maxRetries: 1,
        baseRetryDelayMs: 1,
        fetchImpl: alwaysFailFetch,
      }),
    ).rejects.toThrow("Network disconnected");
  });

  it("supports TransferController pause/resume and completed chunk checkpoints", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const chunkSizeBytes = 1024;
    const chunkCount = 3;
    const payload = new Uint8Array(chunkSizeBytes * chunkCount);
    payload.fill(0x55);

    const controller = new TransferController({ attachWindowListeners: false });
    const uploadedOrder: number[] = [];
    const sharedCompleted = new Set<number>();

    const mockFetch: typeof fetch = async (input) => {
      const idx = Number(/chunk-(\d+)$/.exec(String(input))?.[1] ?? -1);
      uploadedOrder.push(idx);
      if (idx === 0) {
        controller.pause();
        setTimeout(() => controller.resume(), 25);
      }
      return new Response(null, { status: 200 });
    };

    const result = await uploadEncryptedChunksParallel({
      source: fromBytes(payload),
      payloadKey,
      transferUuid: TRANSFER_UUID,
      chunkCount,
      chunkSizeBytes,
      uploadUrls: [
        "https://storage.local/chunk-0",
        "https://storage.local/chunk-1",
        "https://storage.local/chunk-2",
      ],
      concurrency: 1,
      baseRetryDelayMs: 0,
      fetchImpl: mockFetch,
      controller,
      completedIndices: sharedCompleted,
    });

    expect(result.uploadedCount).toBe(3);
    expect(uploadedOrder).toEqual([0, 1, 2]);
    expect(Array.from(sharedCompleted).sort()).toEqual([0, 1, 2]);
    controller.dispose();
  });
});
