import { describe, expect, it } from "vitest";
import {
  buildBundleManifest,
  decryptChunks,
  decryptMetadata,
  deriveTransferKeys,
  encryptChunks,
  encryptMetadata,
  extractFileSlices,
  fromBlobs,
  fromBytes,
  fromMultiSource,
  GatewardCryptoError,
  generateMasterTransferKey,
  normalizeTransferFiles,
  sanitizeBundleFilename,
  type TransferBundleMetadata,
  type TransferMetadataV1,
  zeroByteBuffers,
} from "../index";

describe("Multi-File Encrypted Bundles (v1 & v2)", () => {
  const transferUuid = "33333333-3333-4333-8333-333333333333";

  it("preserves full v1 single-secret and single-file backward compatibility", async () => {
    const mtk = generateMasterTransferKey();
    const { metadataKey } = await deriveTransferKeys(mtk, transferUuid);

    const v1File: TransferMetadataV1 = {
      version: 1,
      kind: "file",
      filename: "legacy-report.pdf",
      mimeType: "application/pdf",
      originalSizeBytes: 1024,
      chunkCount: 1,
      chunkSizeBytes: 5 * 1024 * 1024,
    };

    const encrypted = await encryptMetadata(v1File, metadataKey, transferUuid);
    const decrypted = await decryptMetadata(encrypted, metadataKey, transferUuid);
    expect(decrypted).toEqual(v1File);

    const normalized = normalizeTransferFiles(decrypted);
    expect(normalized).toEqual([
      {
        name: "legacy-report.pdf",
        mimeType: "application/pdf",
        size: 1024,
        byteOffset: 0,
        byteLength: 1024,
      },
    ]);
  });

  it("sanitizes filenames and enforces contiguous byte ranges on v2 bundles", async () => {
    expect(sanitizeBundleFilename("../../secrets/.env")).toBe(".env");
    expect(sanitizeBundleFilename("C:\\Users\\Alice\\tax\\q4.pdf")).toBe("q4.pdf");

    const mtk = generateMasterTransferKey();
    const { metadataKey } = await deriveTransferKeys(mtk, transferUuid);

    const validManifest = buildBundleManifest(
      [
        { name: "../../dir/report.txt", type: "text/plain", size: 12 },
        { name: "report.txt", type: "text/plain", size: 0 },
        { name: "image.png", type: "image/png", size: 40 },
      ],
      64,
    );

    expect(validManifest.files.map((f) => f.name)).toEqual([
      "report.txt",
      "report (2).txt",
      "image.png",
    ]);
    expect(validManifest.originalSizeBytes).toBe(52);
    expect(validManifest.chunkCount).toBe(1);

    // Reject path traversal directly in metadata
    const badPath: TransferBundleMetadata = {
      ...validManifest,
      files: [
        {
          name: "../evil.txt",
          mimeType: "text/plain",
          size: 52,
          byteOffset: 0,
          byteLength: 52,
        },
      ],
    };
    await expect(
      encryptMetadata(badPath, metadataKey, transferUuid),
    ).rejects.toThrow(GatewardCryptoError);

    // Reject non-contiguous offsets
    const badGap: TransferBundleMetadata = {
      ...validManifest,
      files: [
        {
          name: "a.txt",
          mimeType: "text/plain",
          size: 10,
          byteOffset: 0,
          byteLength: 10,
        },
        {
          name: "b.txt",
          mimeType: "text/plain",
          size: 42,
          byteOffset: 11,
          byteLength: 42,
        },
      ],
    };
    await expect(
      encryptMetadata(badGap, metadataKey, transferUuid),
    ).rejects.toThrow(GatewardCryptoError);

    // Reject > 50 files
    const tooMany = Array.from({ length: 51 }, (_, i) => ({
      name: `file-${i}.txt`,
      size: 1,
    }));
    expect(() => buildBundleManifest(tooMany)).toThrow(GatewardCryptoError);
  });

  it("streams multi-file bundles lazily across chunk boundaries and extracts files selectively", async () => {
    const file1 = new TextEncoder().encode("ENV_SECRET=super-secret-value-1234567890\nAPI_KEY=gw_live_9876543210\n");
    const file2Empty = new Uint8Array(0);
    const file3Binary = new Uint8Array(175);
    for (let i = 0; i < file3Binary.byteLength; i++) {
      file3Binary[i] = (i * 7 + 13) & 0xff;
    }

    const chunkSize = 64; // Force 4+ chunks across file boundaries
    const manifest = buildBundleManifest(
      [
        { name: ".env", type: "text/plain", size: file1.byteLength },
        { name: "empty.txt", type: "text/plain", size: 0 },
        { name: "payload.bin", type: "application/octet-stream", size: file3Binary.byteLength },
      ],
      chunkSize,
    );
    expect(manifest.chunkCount).toBe(
      Math.ceil((file1.byteLength + file3Binary.byteLength) / chunkSize),
    );

    const mtk = generateMasterTransferKey();
    const { metadataKey, payloadKey } = await deriveTransferKeys(mtk, transferUuid);
    const encryptedMetadata = await encryptMetadata(
      manifest,
      metadataKey,
      transferUuid,
    );

    // Verify fromBlobs & fromMultiSource parity
    const blobSource = fromBlobs([
      new Blob([file1]),
      new Blob([file2Empty]),
      new Blob([file3Binary]),
    ]);
    const byteSource = fromMultiSource([
      fromBytes(file1),
      fromBytes(file2Empty),
      fromBytes(file3Binary),
    ]);
    expect(blobSource.size).toBe(byteSource.size);

    const wireChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(byteSource, {
      payloadKey,
      transferUuid,
      chunkSizeBytes: chunkSize,
    })) {
      wireChunks.push(chunk.ciphertext);
    }

    const decryptedMeta = await decryptMetadata(
      encryptedMetadata,
      metadataKey,
      transferUuid,
    );
    expect(decryptedMeta.version).toBe(2);

    const decryptedChunks: Uint8Array<ArrayBuffer>[] = [];
    for await (const part of decryptChunks(wireChunks, {
      payloadKey,
      transferUuid,
      expectedChunkCount: decryptedMeta.chunkCount,
    })) {
      decryptedChunks.push(part.plaintext);
    }

    const entries = normalizeTransferFiles(decryptedMeta);
    expect(entries.length).toBe(3);

    const rebuild = (entryIndex: number): Uint8Array => {
      const entry = entries[entryIndex]!;
      const slices = extractFileSlices(
        decryptedChunks,
        entry.byteOffset,
        entry.byteLength,
      );
      const out = new Uint8Array(entry.byteLength);
      let off = 0;
      for (const s of slices) {
        out.set(s, off);
        off += s.byteLength;
      }
      return out;
    };

    expect(rebuild(0)).toEqual(file1);
    expect(rebuild(1)).toEqual(file2Empty);
    expect(rebuild(2)).toEqual(file3Binary);

    // Explicit RAM zeroing clears all decrypted chunks
    zeroByteBuffers(decryptedChunks);
    for (const c of decryptedChunks) {
      expect(c.every((byte) => byte === 0)).toBe(true);
    }
  });
});
