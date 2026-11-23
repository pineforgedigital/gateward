import { describe, expect, it } from "vitest";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_OVERHEAD_BYTES,
  buildChunkAad,
  calculateChunkCount,
  CHUNK_SIZE_BYTES,
  collectDecryptedBytes,
  decodeBase64Url,
  decodeMasterTransferKey,
  decryptChunk,
  decryptChunks,
  decryptMetadata,
  decryptTextSecret,
  deriveTransferKeys,
  encodeBase64Url,
  encodeMasterTransferKey,
  encryptChunks,
  encryptMetadata,
  encryptTextSecret,
  GatewardCryptoError,
  generateMasterTransferKey,
  MTK_BYTES,
  type TransferMetadata,
} from "@/lib/crypto";

const TRANSFER_UUID = "550e8400-e29b-41d4-a716-446655440000";
const OTHER_TRANSFER_UUID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

function flipBit(bytes: Uint8Array, byteOffset: number, bitMask = 0x01): Uint8Array {
  const copy = new Uint8Array(bytes);
  const current = copy[byteOffset];
  if (current === undefined) {
    throw new Error(`Offset ${byteOffset} out of bounds for length ${copy.byteLength}`);
  }
  copy[byteOffset] = current ^ bitMask;
  return copy;
}

function createDeterministicPayload(length: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    data[i] = (i * 31 + (i >> 8) + (i >> 16)) & 0xff;
  }
  return data;
}

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.byteLength).toBe(expected.byteLength);
  for (let i = 0; i < expected.byteLength; i++) {
    if (actual[i] !== expected[i]) {
      throw new Error(
        `Byte mismatch at index ${i}: expected ${expected[i]}, got ${actual[i]}`,
      );
    }
  }
}

describe("Base64URL & Master Transfer Key (MTK)", () => {
  it("generates 256-bit MTKs and round-trips via unpadded Base64URL", () => {
    const mtk1 = generateMasterTransferKey();
    const mtk2 = generateMasterTransferKey();

    expect(mtk1.byteLength).toBe(MTK_BYTES);
    expect(mtk2.byteLength).toBe(MTK_BYTES);
    expect(encodeMasterTransferKey(mtk1)).not.toBe(encodeMasterTransferKey(mtk2));

    const encoded = encodeMasterTransferKey(mtk1);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(encoded).not.toContain("=");

    const decoded = decodeMasterTransferKey(encoded);
    assertBytesEqual(decoded, mtk1);
  });

  it("encodes and decodes arbitrary byte sequences without padding", () => {
    const samples = [
      new Uint8Array([]),
      new Uint8Array([0]),
      new Uint8Array([0xfb, 0xff, 0xbf]),
      new Uint8Array([1, 2, 3, 4, 5]),
    ];

    for (const sample of samples) {
      const encoded = encodeBase64Url(sample);
      expect(encoded).not.toContain("=");
      if (sample.byteLength === 0) {
        expect(encoded).toBe("");
      } else {
        assertBytesEqual(decodeBase64Url(encoded), sample);
      }
    }
  });

  it("rejects padded, malformed, or wrong-length MTKs", () => {
    expect(() => decodeBase64Url("")).toThrowError(GatewardCryptoError);
    expect(() => decodeBase64Url("AAAA=")).toThrowError(GatewardCryptoError);
    expect(() => decodeBase64Url("abc+def/")).toThrowError(GatewardCryptoError);
    expect(() => decodeBase64Url("A")).toThrowError(GatewardCryptoError);

    expect(() => encodeMasterTransferKey(new Uint8Array(31))).toThrowError(
      GatewardCryptoError,
    );
    expect(() => encodeMasterTransferKey(new Uint8Array(33))).toThrowError(
      GatewardCryptoError,
    );

    const shortEncoded = encodeBase64Url(new Uint8Array(31));
    expect(() => decodeMasterTransferKey(shortEncoded)).toThrowError(
      GatewardCryptoError,
    );
  });
});

describe("Chunk AAD encoding & metadata", () => {
  it("constructs AAD as UTF8(transferUuid) || uint32_be(chunkIndex) || uint8(isLast)", () => {
    const aad = buildChunkAad(TRANSFER_UUID, 0x01020304, true);
    const uuidBytes = new TextEncoder().encode(TRANSFER_UUID);

    expect(aad.byteLength).toBe(uuidBytes.byteLength + 5);
    assertBytesEqual(aad.subarray(0, uuidBytes.byteLength), uuidBytes);
    expect(Array.from(aad.subarray(uuidBytes.byteLength))).toEqual([
      0x01, 0x02, 0x03, 0x04, 0x01,
    ]);

    const nonLast = buildChunkAad(TRANSFER_UUID, 0, false);
    expect(Array.from(nonLast.subarray(uuidBytes.byteLength))).toEqual([
      0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
  });

  it("round-trips encrypted metadata JSON with transferUuid AAD", async () => {
    const mtk = generateMasterTransferKey();
    const { metadataKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const metadata: TransferMetadata = {
      version: 1,
      kind: "file",
      filename: "Q4-credentials 🔐.env",
      mimeType: "text/plain",
      originalSizeBytes: 12_345_678,
      chunkCount: 3,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };

    const encrypted = await encryptMetadata(metadata, metadataKey, TRANSFER_UUID);
    expect(encrypted.byteLength).toBeGreaterThan(AES_GCM_OVERHEAD_BYTES);

    const decrypted = await decryptMetadata(encrypted, metadataKey, TRANSFER_UUID);
    expect(decrypted).toEqual(metadata);
  });
});

describe("Section 7 Gate 1: Payload round-trips (0B, 1KB secret, 25MB+ multi-chunk)", () => {
  it("round-trips a 0-byte payload as 1 authenticated chunk", async () => {
    const mtk = generateMasterTransferKey();
    const encodedMtk = encodeMasterTransferKey(mtk);
    const { payloadKey } = await deriveTransferKeys(
      decodeMasterTransferKey(encodedMtk),
      TRANSFER_UUID,
    );

    expect(calculateChunkCount(0)).toBe(1);

    const encryptedChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(new Uint8Array(0), {
      payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      expect(chunk.chunkIndex).toBe(0);
      expect(chunk.totalChunks).toBe(1);
      expect(chunk.isLastChunk).toBe(true);
      expect(chunk.plaintextSize).toBe(0);
      expect(chunk.ciphertext.byteLength).toBe(AES_GCM_OVERHEAD_BYTES);
      encryptedChunks.push(chunk.ciphertext);
    }

    expect(encryptedChunks).toHaveLength(1);

    const decrypted = await collectDecryptedBytes(
      decryptChunks(encryptedChunks, {
        payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: 1,
      }),
    );
    expect(decrypted.byteLength).toBe(0);
  });

  it("round-trips a 1 KB UTF-8 text secret and metadata", async () => {
    const secret =
      "db_password=correct-horse-battery-staple-🔐\n" +
      "token=" +
      "a".repeat(980);
    expect(new TextEncoder().encode(secret).byteLength).toBeGreaterThan(1000);

    const mtk = generateMasterTransferKey();
    const { metadataKey, payloadKey } = await deriveTransferKeys(
      mtk,
      TRANSFER_UUID,
    );

    const encryptedSecretChunks = await encryptTextSecret(secret, {
      payloadKey,
      transferUuid: TRANSFER_UUID,
    });
    expect(encryptedSecretChunks).toHaveLength(1);

    const metadata: TransferMetadata = {
      version: 1,
      kind: "secret",
      mimeType: "text/plain; charset=utf-8",
      originalSizeBytes: new TextEncoder().encode(secret).byteLength,
      chunkCount: encryptedSecretChunks.length,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };

    const encryptedMeta = await encryptMetadata(
      metadata,
      metadataKey,
      TRANSFER_UUID,
    );

    // Simulate recipient reading MTK from #fragment
    const recipientKeys = await deriveTransferKeys(
      decodeMasterTransferKey(encodeMasterTransferKey(mtk)),
      TRANSFER_UUID,
    );

    const decryptedMeta = await decryptMetadata(
      encryptedMeta,
      recipientKeys.metadataKey,
      TRANSFER_UUID,
    );
    expect(decryptedMeta).toEqual(metadata);

    const decryptedSecret = await decryptTextSecret(
      encryptedSecretChunks.map((c) => c.ciphertext),
      {
        payloadKey: recipientKeys.payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: decryptedMeta.chunkCount,
      },
    );
    expect(decryptedSecret).toBe(secret);
  });

  it("round-trips an exact 25 MiB (5-chunk) payload with unique IVs per chunk", async () => {
    const payloadSize = 5 * CHUNK_SIZE_BYTES; // 26,214,400 bytes (25 MiB)
    const plaintext = createDeterministicPayload(payloadSize);

    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const ciphertexts: Uint8Array[] = [];
    const seenIvs = new Set<string>();

    for await (const chunk of encryptChunks(plaintext, {
      payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      expect(chunk.totalChunks).toBe(5);
      expect(chunk.plaintextSize).toBe(CHUNK_SIZE_BYTES);
      expect(chunk.ciphertext.byteLength).toBe(
        CHUNK_SIZE_BYTES + AES_GCM_OVERHEAD_BYTES,
      );
      expect(chunk.isLastChunk).toBe(chunk.chunkIndex === 4);

      const ivHex = Array.from(chunk.ciphertext.subarray(0, AES_GCM_IV_BYTES))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      expect(seenIvs.has(ivHex)).toBe(false);
      seenIvs.add(ivHex);

      ciphertexts.push(chunk.ciphertext);
    }

    expect(ciphertexts).toHaveLength(5);
    expect(seenIvs.size).toBe(5);

    const decrypted = await collectDecryptedBytes(
      decryptChunks(ciphertexts, {
        payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: 5,
      }),
    );
    assertBytesEqual(decrypted, plaintext);
  });

  it("round-trips a 25 MiB + 137 byte (6-chunk) Blob via streaming slice adapter", async () => {
    const tailBytes = 137;
    const payloadSize = 5 * CHUNK_SIZE_BYTES + tailBytes;
    const rawBytes = createDeterministicPayload(payloadSize);
    const blob = new Blob([rawBytes]);

    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const ciphertexts: Uint8Array[] = [];
    for await (const chunk of encryptChunks(blob, {
      payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      expect(chunk.totalChunks).toBe(6);
      const expectedPlaintextSize =
        chunk.chunkIndex === 5 ? tailBytes : CHUNK_SIZE_BYTES;
      expect(chunk.plaintextSize).toBe(expectedPlaintextSize);
      expect(chunk.ciphertext.byteLength).toBe(
        expectedPlaintextSize + AES_GCM_OVERHEAD_BYTES,
      );
      ciphertexts.push(chunk.ciphertext);
    }

    expect(ciphertexts).toHaveLength(6);

    const decrypted = await collectDecryptedBytes(
      decryptChunks(ciphertexts, {
        payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: 6,
      }),
    );
    assertBytesEqual(decrypted, rawBytes);
  });
});

describe("Section 7 Gate 2: 1-bit tamper detection", () => {
  it("rejects 1-bit flips in chunk IV, ciphertext body, and GCM auth tag", async () => {
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const encrypted = await encryptTextSecret("sensitive-api-key-12345", {
      payloadKey,
      transferUuid: TRANSFER_UUID,
    });
    const chunk0 = encrypted[0];
    expect(chunk0).toBeDefined();
    if (!chunk0) return;

    const wire = chunk0.ciphertext;

    // Flip 1 bit in IV (byte 0), ciphertext body (byte 14), and GCM auth tag (last byte)
    for (const offset of [0, 14, wire.byteLength - 1]) {
      const tampered = flipBit(wire, offset);
      await expect(
        decryptChunk({
          ciphertext: tampered,
          payloadKey,
          transferUuid: TRANSFER_UUID,
          chunkIndex: 0,
          isLastChunk: true,
        }),
      ).rejects.toThrow();
    }
  });

  it("rejects 1-bit flips in encrypted metadata and mismatched transferUuid AAD", async () => {
    const mtk = generateMasterTransferKey();
    const { metadataKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const meta: TransferMetadata = {
      version: 1,
      kind: "file",
      filename: "ledger.csv",
      mimeType: "text/csv",
      originalSizeBytes: 2048,
      chunkCount: 1,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };

    const encryptedMeta = await encryptMetadata(meta, metadataKey, TRANSFER_UUID);

    for (const offset of [0, 15, encryptedMeta.byteLength - 1]) {
      const tampered = flipBit(encryptedMeta, offset);
      await expect(
        decryptMetadata(tampered, metadataKey, TRANSFER_UUID),
      ).rejects.toThrow();
    }

    await expect(
      decryptMetadata(encryptedMeta, metadataKey, OTHER_TRANSFER_UUID),
    ).rejects.toThrow();
  });
});

describe("Section 7 Gate 3: Chunk reordering, truncation, and extra chunks", () => {
  it("fails AAD verification when chunks are reordered (swapping chunk 0 and chunk 1)", async () => {
    const chunkSizeBytes = 1024;
    const payload = createDeterministicPayload(chunkSizeBytes * 3);
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const ciphertexts: Uint8Array[] = [];
    for await (const chunk of encryptChunks(payload, {
      payloadKey,
      transferUuid: TRANSFER_UUID,
      chunkSizeBytes,
    })) {
      ciphertexts.push(chunk.ciphertext);
    }

    expect(ciphertexts).toHaveLength(3);
    const reordered = [ciphertexts[1]!, ciphertexts[0]!, ciphertexts[2]!];

    await expect(
      collectDecryptedBytes(
        decryptChunks(reordered, {
          payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 3,
        }),
      ),
    ).rejects.toThrow();
  });

  it("fails when the final chunk is dropped (both honest and forged chunk counts)", async () => {
    const chunkSizeBytes = 1024;
    const payload = createDeterministicPayload(chunkSizeBytes * 3);
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const ciphertexts: Uint8Array[] = [];
    for await (const chunk of encryptChunks(payload, {
      payloadKey,
      transferUuid: TRANSFER_UUID,
      chunkSizeBytes,
    })) {
      ciphertexts.push(chunk.ciphertext);
    }

    const truncated = ciphertexts.slice(0, 2);

    // Case A: Receiver expects 3 chunks, stream ends at 2 -> TRUNCATED_STREAM
    await expect(
      collectDecryptedBytes(
        decryptChunks(truncated, {
          payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 3,
        }),
      ),
    ).rejects.toMatchObject({
      name: "GatewardCryptoError",
      code: "TRUNCATED_STREAM",
    });

    // Case B: Compromised server lies and claims expectedChunkCount = 2 ->
    // chunk 1 was encrypted with isLastChunk = false, so AAD check with isLastChunk = true fails.
    await expect(
      collectDecryptedBytes(
        decryptChunks(truncated, {
          payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 2,
        }),
      ),
    ).rejects.toThrow();
  });

  it("rejects extra trailing chunks beyond expectedChunkCount", async () => {
    const chunkSizeBytes = 1024;
    const payload = createDeterministicPayload(chunkSizeBytes * 2);
    const mtk = generateMasterTransferKey();
    const { payloadKey } = await deriveTransferKeys(mtk, TRANSFER_UUID);

    const ciphertexts: Uint8Array[] = [];
    for await (const chunk of encryptChunks(payload, {
      payloadKey,
      transferUuid: TRANSFER_UUID,
      chunkSizeBytes,
    })) {
      ciphertexts.push(chunk.ciphertext);
    }

    const withExtra = [...ciphertexts, ciphertexts[1]!];

    await expect(
      collectDecryptedBytes(
        decryptChunks(withExtra, {
          payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 2,
        }),
      ),
    ).rejects.toMatchObject({
      name: "GatewardCryptoError",
      code: "EXTRA_CHUNKS",
    });
  });
});

describe("Section 7 Gate 4: HKDF key isolation & salt binding", () => {
  it("prevents decrypting payload chunks with metadataKey and metadata with payloadKey", async () => {
    const mtk = generateMasterTransferKey();
    const { metadataKey, payloadKey } = await deriveTransferKeys(
      mtk,
      TRANSFER_UUID,
    );

    const secretChunks = await encryptTextSecret("isolated-secret", {
      payloadKey,
      transferUuid: TRANSFER_UUID,
    });
    const encryptedMeta = await encryptMetadata(
      {
        version: 1,
        kind: "secret",
        mimeType: "text/plain",
        originalSizeBytes: 15,
        chunkCount: 1,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      },
      metadataKey,
      TRANSFER_UUID,
    );

    // Cross-use: metadataKey on payload chunk must fail
    await expect(
      decryptChunk({
        ciphertext: secretChunks[0]!.ciphertext,
        payloadKey: metadataKey,
        transferUuid: TRANSFER_UUID,
        chunkIndex: 0,
        isLastChunk: true,
      }),
    ).rejects.toThrow();

    // Cross-use: payloadKey on metadata must fail
    await expect(
      decryptMetadata(encryptedMeta, payloadKey, TRANSFER_UUID),
    ).rejects.toThrow();
  });

  it("isolates derived subkeys by transferUuid salt even with identical MTK", async () => {
    const mtk = generateMasterTransferKey();
    const keysA = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const keysB = await deriveTransferKeys(mtk, OTHER_TRANSFER_UUID);

    const chunksA = await encryptTextSecret("salt-bound-secret", {
      payloadKey: keysA.payloadKey,
      transferUuid: TRANSFER_UUID,
    });
    const metaA = await encryptMetadata(
      {
        version: 1,
        kind: "secret",
        mimeType: "text/plain",
        originalSizeBytes: 17,
        chunkCount: 1,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      },
      keysA.metadataKey,
      TRANSFER_UUID,
    );

    await expect(
      decryptChunk({
        ciphertext: chunksA[0]!.ciphertext,
        payloadKey: keysB.payloadKey,
        transferUuid: TRANSFER_UUID,
        chunkIndex: 0,
        isLastChunk: true,
      }),
    ).rejects.toThrow();

    await expect(
      decryptMetadata(metaA, keysB.metadataKey, TRANSFER_UUID),
    ).rejects.toThrow();
  });
});
