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
  generateMasterTransferKey,
  generatePinSalt,
  generateServerKeyShare,
  type TransferMetadata,
} from "@/lib/crypto";

const TRANSFER_UUID = "99999999-8888-4777-8666-555555555555";

describe("Split-Key (Two-Key Turn) Web Crypto derivation", () => {
  it("round-trips Split-Key encrypted payload when both KeyA and KeyB are combined", async () => {
    const keyA = generateMasterTransferKey();
    const keyB = generateServerKeyShare();
    const plaintext = new TextEncoder().encode("two-key-turn-secret-payload");

    const metadata: TransferMetadata = {
      version: 1,
      kind: "secret",
      mimeType: "text/plain; charset=utf-8",
      originalSizeBytes: plaintext.byteLength,
      chunkCount: 1,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };

    const senderKeys = await deriveTransferKeys(
      keyA,
      TRANSFER_UUID,
      undefined,
      keyB,
    );
    const encMeta = await encryptMetadata(
      metadata,
      senderKeys.metadataKey,
      TRANSFER_UUID,
    );
    const encryptedChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(plaintext, {
      payloadKey: senderKeys.payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      encryptedChunks.push(chunk.ciphertext);
    }

    const recipientKeys = await deriveTransferKeys(
      keyA,
      TRANSFER_UUID,
      undefined,
      keyB,
    );
    const decMeta = await decryptMetadata(
      encMeta,
      recipientKeys.metadataKey,
      TRANSFER_UUID,
    );
    expect(decMeta.originalSizeBytes).toBe(plaintext.byteLength);

    async function* sourceChunks() {
      for (const c of encryptedChunks) yield c;
    }

    const decBytes = await collectDecryptedBytes(
      decryptChunks(sourceChunks(), {
        payloadKey: recipientKeys.payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: 1,
      }),
    );
    expect(new TextDecoder().decode(decBytes)).toBe(
      "two-key-turn-secret-payload",
    );
  });

  it("rejects decryption when KeyB is missing or wrong", async () => {
    const keyA = generateMasterTransferKey();
    const keyB = generateServerKeyShare();
    const wrongKeyB = generateServerKeyShare();
    const plaintext = new TextEncoder().encode("requires-both-keys");

    const senderKeys = await deriveTransferKeys(
      keyA,
      TRANSFER_UUID,
      undefined,
      keyB,
    );
    const encryptedChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(plaintext, {
      payloadKey: senderKeys.payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      encryptedChunks.push(chunk.ciphertext);
    }

    const missingBKeys = await deriveTransferKeys(keyA, TRANSFER_UUID);
    await expect(
      collectDecryptedBytes(
        decryptChunks(
          (async function* () {
            for (const c of encryptedChunks) yield c;
          })(),
          {
            payloadKey: missingBKeys.payloadKey,
            transferUuid: TRANSFER_UUID,
            expectedChunkCount: 1,
          },
        ),
      ),
    ).rejects.toThrow();

    const wrongBKeys = await deriveTransferKeys(
      keyA,
      TRANSFER_UUID,
      undefined,
      wrongKeyB,
    );
    await expect(
      collectDecryptedBytes(
        decryptChunks(
          (async function* () {
            for (const c of encryptedChunks) yield c;
          })(),
          {
            payloadKey: wrongBKeys.payloadKey,
            transferUuid: TRANSFER_UUID,
            expectedChunkCount: 1,
          },
        ),
      ),
    ).rejects.toThrow();
  });

  it("supports combining KeyA || KeyB || pinKey and validates KeyB byte length", async () => {
    const keyA = generateMasterTransferKey();
    const keyB = generateServerKeyShare();
    const pinSalt = generatePinSalt();
    const { pinKey } = await deriveSplitPinKeys("842159", pinSalt);
    const plaintext = new TextEncoder().encode("split-key-plus-2fa-pin");

    const senderKeys = await deriveTransferKeys(
      keyA,
      TRANSFER_UUID,
      pinKey,
      keyB,
    );
    const encryptedChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(plaintext, {
      payloadKey: senderKeys.payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      encryptedChunks.push(chunk.ciphertext);
    }

    const withoutPin = await deriveTransferKeys(
      keyA,
      TRANSFER_UUID,
      undefined,
      keyB,
    );
    await expect(
      collectDecryptedBytes(
        decryptChunks(
          (async function* () {
            for (const c of encryptedChunks) yield c;
          })(),
          {
            payloadKey: withoutPin.payloadKey,
            transferUuid: TRANSFER_UUID,
            expectedChunkCount: 1,
          },
        ),
      ),
    ).rejects.toThrow();

    const withPin = await deriveTransferKeys(keyA, TRANSFER_UUID, pinKey, keyB);
    const decBytes = await collectDecryptedBytes(
      decryptChunks(
        (async function* () {
          for (const c of encryptedChunks) yield c;
        })(),
        {
          payloadKey: withPin.payloadKey,
          transferUuid: TRANSFER_UUID,
          expectedChunkCount: 1,
        },
      ),
    );
    expect(new TextDecoder().decode(decBytes)).toBe("split-key-plus-2fa-pin");

    await expect(
      deriveTransferKeys(keyA, TRANSFER_UUID, undefined, new Uint8Array(16)),
    ).rejects.toThrow();
  });
});
