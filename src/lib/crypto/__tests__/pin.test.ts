import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE_BYTES,
  collectDecryptedBytes,
  decryptChunks,
  decryptMetadata,
  deriveSplitPinKeys,
  deriveTransferKeys,
  encryptChunks,
  encryptMetadata,
  encryptTextSecret,
  GatewardCryptoError,
  generateMasterTransferKey,
  generatePinSalt,
  PIN_AUTH_VERIFIER_BYTES,
  PIN_KDF_ITERATIONS,
  PIN_KEY_BYTES,
  PIN_SALT_BYTES,
  type TransferMetadata,
} from "@/lib/crypto";

const TRANSFER_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("2FA PIN Split-Key KDF & HKDF Mixing", () => {
  it("derives 32-byte pinAuthVerifier and pinKey and round-trips PIN-protected payloads", async () => {
    const pin = "849201";
    const pinSalt = generatePinSalt();
    expect(pinSalt.byteLength).toBe(PIN_SALT_BYTES);

    const { pinAuthVerifier, pinKey } = await deriveSplitPinKeys(
      pin,
      pinSalt,
      PIN_KDF_ITERATIONS,
    );
    expect(pinAuthVerifier.byteLength).toBe(PIN_AUTH_VERIFIER_BYTES);
    expect(pinKey.byteLength).toBe(PIN_KEY_BYTES);

    const mtk = generateMasterTransferKey();
    const senderKeys = await deriveTransferKeys(mtk, TRANSFER_UUID, pinKey);

    const secret = "pin-protected-api-token-9999";
    const encChunks = await encryptTextSecret(secret, {
      payloadKey: senderKeys.payloadKey,
      transferUuid: TRANSFER_UUID,
    });
    const metadata: TransferMetadata = {
      version: 1,
      kind: "secret",
      mimeType: "text/plain; charset=utf-8",
      originalSizeBytes: new TextEncoder().encode(secret).byteLength,
      chunkCount: encChunks.length,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };
    const encMeta = await encryptMetadata(
      metadata,
      senderKeys.metadataKey,
      TRANSFER_UUID,
    );

    // Recipient re-derives with exact PIN & salt
    const recipientPin = await deriveSplitPinKeys(
      pin,
      pinSalt,
      PIN_KDF_ITERATIONS,
    );
    expect(recipientPin.pinAuthVerifier).toEqual(pinAuthVerifier);
    const recipientKeys = await deriveTransferKeys(
      mtk,
      TRANSFER_UUID,
      recipientPin.pinKey,
    );

    const decMeta = await decryptMetadata(
      encMeta,
      recipientKeys.metadataKey,
      TRANSFER_UUID,
    );
    expect(decMeta).toEqual(metadata);

    const decBytes = await collectDecryptedBytes(
      decryptChunks(
        encChunks.map((c) => c.ciphertext),
        {
          payloadKey: recipientKeys.payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: decMeta.chunkCount,
        },
      ),
    );
    expect(new TextDecoder().decode(decBytes)).toBe(secret);
  });

  it("rejects decryption with wrong PIN or omitted PIN even when MTK is known", async () => {
    const pinSalt = generatePinSalt();
    const { pinKey } = await deriveSplitPinKeys("123456", pinSalt);
    const mtk = generateMasterTransferKey();

    const senderKeys = await deriveTransferKeys(mtk, TRANSFER_UUID, pinKey);
    const encChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(
      new TextEncoder().encode("locked-payload"),
      { payloadKey: senderKeys.payloadKey, transferUuid: TRANSFER_UUID },
    )) {
      encChunks.push(chunk.ciphertext);
    }
    const encMeta = await encryptMetadata(
      {
        version: 1,
        kind: "secret",
        mimeType: "text/plain",
        originalSizeBytes: 14,
        chunkCount: 1,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
      },
      senderKeys.metadataKey,
      TRANSFER_UUID,
    );

    // Wrong PIN
    const wrongPin = await deriveSplitPinKeys("654321", pinSalt);
    const wrongKeys = await deriveTransferKeys(
      mtk,
      TRANSFER_UUID,
      wrongPin.pinKey,
    );
    await expect(
      decryptMetadata(encMeta, wrongKeys.metadataKey, TRANSFER_UUID),
    ).rejects.toThrow();
    await expect(
      collectDecryptedBytes(
        decryptChunks(encChunks, {
          payloadKey: wrongKeys.payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 1,
        }),
      ),
    ).rejects.toThrow();

    // Missing PIN (e.g., stolen #fragment URL only)
    const noPinKeys = await deriveTransferKeys(mtk, TRANSFER_UUID);
    await expect(
      decryptMetadata(encMeta, noPinKeys.metadataKey, TRANSFER_UUID),
    ).rejects.toThrow();
    await expect(
      collectDecryptedBytes(
        decryptChunks(encChunks, {
          payloadKey: noPinKeys.payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 1,
        }),
      ),
    ).rejects.toThrow();
  });

  it("validates pinKey length and keeps non-PIN deriveTransferKeys backward compatible", async () => {
    const mtk = generateMasterTransferKey();
    await expect(
      deriveTransferKeys(mtk, TRANSFER_UUID, new Uint8Array(31)),
    ).rejects.toThrowError(GatewardCryptoError);

    const k1 = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const k2 = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const enc = await encryptTextSecret("no-pin-transfer", {
      payloadKey: k1.payloadKey,
      transferUuid: TRANSFER_UUID,
    });
    const dec = await collectDecryptedBytes(
      decryptChunks(
        enc.map((c) => c.ciphertext),
        {
          payloadKey: k2.payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 1,
        },
      ),
    );
    expect(new TextDecoder().decode(dec)).toBe("no-pin-transfer");
  });
});
