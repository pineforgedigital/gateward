import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

  it("auto-waits during offline network drops without burning retry budget and resumes next unsent chunk", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const chunkSizeBytes = 1024;
    const chunkCount = 3;
    const payload = new Uint8Array(chunkSizeBytes * chunkCount);
    payload.fill(0x33);

    const controller = new TransferController({ attachWindowListeners: false });
    const sharedCompleted = new Set<number>();
    const uploadedChunks: number[] = [];
    let droppedOnce = false;

    const mockFetch: typeof fetch = async (input) => {
      const idx = Number(/chunk-(\d+)$/.exec(String(input))?.[1] ?? -1);
      if (idx === 1 && !droppedOnce) {
        droppedOnce = true;
        controller.setOffline(true);
        setTimeout(() => controller.setOffline(false), 25);
        throw new TypeError("Failed to fetch");
      }
      uploadedChunks.push(idx);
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
      maxRetries: 0, // Proves offline wait does not consume online retry budget
      baseRetryDelayMs: 0,
      fetchImpl: mockFetch,
      controller,
      completedIndices: sharedCompleted,
    });

    expect(result.uploadedCount).toBe(3);
    expect(uploadedChunks).toEqual([0, 1, 2]);
    expect(Array.from(sharedCompleted).sort()).toEqual([0, 1, 2]);
    controller.dispose();
  });

  it("reconciles server-verified chunks on 403 presigned expiry and refreshes remaining URLs without double-counting", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const chunkSizeBytes = 1024;
    const chunkCount = 3;
    const payload = new Uint8Array(chunkSizeBytes * chunkCount);
    payload.fill(0x77);

    const sharedCompleted = new Set<number>();
    const putUrls: string[] = [];
    const progressCounts: number[] = [];
    let refreshCalls = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      putUrls.push(url);
      if (url === "https://storage.local/old-1") {
        return new Response(null, { status: 403 });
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
        "https://storage.local/old-0",
        "https://storage.local/old-1",
        "https://storage.local/old-2",
      ],
      concurrency: 1,
      maxRetries: 2,
      baseRetryDelayMs: 0,
      completedIndices: sharedCompleted,
      fetchImpl: mockFetch,
      onPresignedExpired: async () => {
        refreshCalls += 1;
        // Simulate /api/transfers/[id]/resume reporting chunk 1 already landed
        sharedCompleted.add(1);
        return {
          2: "https://storage.local/fresh-2",
        };
      },
      onProgress: ({ completedChunks }) => {
        progressCounts.push(completedChunks);
      },
    });

    expect(refreshCalls).toBe(1);
    expect(putUrls).toEqual([
      "https://storage.local/old-0",
      "https://storage.local/old-1",
      "https://storage.local/fresh-2",
    ]);
    expect(result.uploadedCount).toBe(2); // chunks 0 and 2 uploaded; chunk 1 reconciled
    expect(progressCounts[progressCounts.length - 1]).toBe(3);
    expect(Array.from(sharedCompleted).sort()).toEqual([0, 1, 2]);
  });

  it("keeps upload keys and resume state strictly in memory (zero localStorage/sessionStorage)", () => {
    const filesToCheck = [
      "src/lib/transfers/uploader.ts",
      "src/lib/transfers/resilient-transfer.ts",
      "src/components/send/useTransferSubmission.ts",
      "src/components/dropbox/usePublicDropboxUpload.ts",
    ];

    for (const relPath of filesToCheck) {
      const source = readFileSync(resolve(process.cwd(), relPath), "utf8");
      expect(source).not.toContain("localStorage");
      expect(source).not.toContain("sessionStorage");
    }

    const sendHook = readFileSync(
      resolve(process.cwd(), "src/components/send/useTransferSubmission.ts"),
      "utf8",
    );
    expect(sendHook).toContain('addEventListener("pagehide"');
    expect(sendHook).toContain("mtkCopy.fill(0)");

    const dropboxHook = readFileSync(
      resolve(process.cwd(), "src/components/dropbox/usePublicDropboxUpload.ts"),
      "utf8",
    );
    expect(dropboxHook).toContain('addEventListener("pagehide"');
  });

  it("fails immediately on non-retryable HTTP 403 PUT responses without retrying", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const payload = new Uint8Array(1024);
    payload.fill(0x22);

    let attempts = 0;
    await expect(
      uploadEncryptedChunksParallel({
        source: fromBytes(payload),
        payloadKey,
        transferUuid: TRANSFER_UUID,
        chunkCount: 1,
        chunkSizeBytes: 1024,
        uploadUrls: ["https://storage.local/forbidden-put"],
        maxRetries: 4,
        baseRetryDelayMs: 500,
        fetchImpl: async () => {
          attempts += 1;
          return new Response(null, { status: 403 });
        },
      }),
    ).rejects.toThrow("HTTP 403");
    expect(attempts).toBe(1);
  });
});
