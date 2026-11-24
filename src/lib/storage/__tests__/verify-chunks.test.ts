import { describe, expect, it } from "vitest";
import { AES_GCM_OVERHEAD_BYTES, CHUNK_SIZE_BYTES } from "@/lib/crypto";
import type { StoredChunkInfo } from "@/lib/storage/s3";
import {
  computeBurnGraceSeconds,
  evaluateStoredChunks,
  expectedChunkCiphertextBytes,
} from "@/lib/storage/verify-chunks";

describe("S3 Chunk Boundary Math & Storage Integrity Verifier", () => {
  it("computes exact ciphertext sizes at 0-byte and exact 5 MiB boundaries", () => {
    // 0-byte payload -> single authenticated empty chunk (28 bytes: 12B IV + 16B tag)
    expect(expectedChunkCiphertextBytes(0, 1, 0)).toBe(AES_GCM_OVERHEAD_BYTES);

    // Exact 5 MiB multiple -> 1 chunk of 5_242_880 + 28
    expect(expectedChunkCiphertextBytes(CHUNK_SIZE_BYTES, 1, 0)).toBe(
      CHUNK_SIZE_BYTES + AES_GCM_OVERHEAD_BYTES,
    );

    // 5 MiB + 1 byte -> 2 chunks (full chunk + 29 bytes)
    expect(expectedChunkCiphertextBytes(CHUNK_SIZE_BYTES + 1, 2, 0)).toBe(
      CHUNK_SIZE_BYTES + AES_GCM_OVERHEAD_BYTES,
    );
    expect(expectedChunkCiphertextBytes(CHUNK_SIZE_BYTES + 1, 2, 1)).toBe(
      1 + AES_GCM_OVERHEAD_BYTES,
    );

    // Exact 10 MiB multiple -> 2 full chunks
    expect(expectedChunkCiphertextBytes(CHUNK_SIZE_BYTES * 2, 2, 0)).toBe(
      CHUNK_SIZE_BYTES + AES_GCM_OVERHEAD_BYTES,
    );
    expect(expectedChunkCiphertextBytes(CHUNK_SIZE_BYTES * 2, 2, 1)).toBe(
      CHUNK_SIZE_BYTES + AES_GCM_OVERHEAD_BYTES,
    );
  });

  it("passes complete matching chunk manifests and rejects missing, spoofed, or extra chunks", () => {
    const validZero: StoredChunkInfo[] = [
      { chunkIndex: 0, key: "transfers/x/chunk-0", sizeBytes: 28, etag: "a" },
    ];
    expect(evaluateStoredChunks(validZero, 1, 0)).toEqual({
      ok: true,
      chunks: validZero,
      totalStoredBytes: 28,
    });

    const twoChunks: StoredChunkInfo[] = [
      {
        chunkIndex: 0,
        key: "transfers/x/chunk-0",
        sizeBytes: CHUNK_SIZE_BYTES + 28,
        etag: "e0",
      },
      {
        chunkIndex: 1,
        key: "transfers/x/chunk-1",
        sizeBytes: 64 + 28,
        etag: "e1",
      },
    ];
    expect(evaluateStoredChunks(twoChunks, 2, CHUNK_SIZE_BYTES + 64).ok).toBe(
      true,
    );

    // Missing chunk 1
    const missing = evaluateStoredChunks([twoChunks[0]!], 2, CHUNK_SIZE_BYTES + 64);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.missingChunks).toEqual([1]);
    }

    // Spoofed/truncated byte count on chunk 1
    const spoofed = evaluateStoredChunks(
      [
        twoChunks[0]!,
        { ...twoChunks[1]!, sizeBytes: 50 },
      ],
      2,
      CHUNK_SIZE_BYTES + 64,
    );
    expect(spoofed.ok).toBe(false);
    if (!spoofed.ok) {
      expect(spoofed.mismatchedChunks).toEqual([
        { chunkIndex: 1, expectedBytes: 92, actualBytes: 50 },
      ]);
    }

    // Extra out-of-range chunk
    const extra = evaluateStoredChunks(
      [
        ...twoChunks,
        { chunkIndex: 2, key: "transfers/x/chunk-2", sizeBytes: 28, etag: "e2" },
      ],
      2,
      CHUNK_SIZE_BYTES + 64,
    );
    expect(extra.ok).toBe(false);
    if (!extra.ok) {
      expect(extra.extraChunks).toEqual([2]);
    }
  });

  it("clamps burn grace lease windows between 15 and 60 minutes", () => {
    expect(computeBurnGraceSeconds(1)).toBe(900);
    expect(computeBurnGraceSeconds(100)).toBe(1800);
    expect(computeBurnGraceSeconds(2048)).toBe(3600);
  });
});
