import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE_BYTES,
  collectDecryptedBytes,
  decryptChunks,
  decryptMetadata,
  deriveTransferKeys,
  encryptChunks,
  encryptMetadata,
  generateIdentityKeyPair,
  generateMasterTransferKey,
  MTK_BYTES,
  type TransferMetadata,
  unwrapMtkForRecipient,
  WRAPPED_MTK_BYTES,
  wrapMtkForRecipient,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";

const TRANSFER_UUID = "550e8400-e29b-41d4-a716-446655440000";
const OTHER_TRANSFER_UUID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

function flipBit(bytes: Uint8Array, offset: number): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[offset] = (copy[offset] ?? 0) ^ 0x01;
  return copy;
}

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.byteLength).toBe(expected.byteLength);
  for (let i = 0; i < expected.byteLength; i++) {
    if (actual[i] !== expected[i]) {
      throw new Error(`Byte mismatch at index ${i}`);
    }
  }
}

describe("Asymmetric X25519 MTK Wrapping (Inbound Dropboxes)", () => {
  it("wraps and unwraps MTK for recipient and decrypts full inbound payload", async () => {
    const recipient = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const wrapped = await wrapMtkForRecipient(
      mtk,
      recipient.publicKey,
      TRANSFER_UUID,
    );
    expect(wrapped.ephemeralPublicKey.byteLength).toBe(
      X25519_PUBLIC_KEY_BYTES,
    );
    expect(wrapped.wrappedMtk.byteLength).toBe(WRAPPED_MTK_BYTES);

    // Sender encrypts metadata & payload with MTK
    const senderKeys = await deriveTransferKeys(mtk, TRANSFER_UUID);
    const payload = new TextEncoder().encode("Q4-client-tax-document-contents");
    const metadata: TransferMetadata = {
      version: 1,
      kind: "file",
      filename: "w2-2026.pdf",
      mimeType: "application/pdf",
      originalSizeBytes: payload.byteLength,
      chunkCount: 1,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
    };
    const encMeta = await encryptMetadata(
      metadata,
      senderKeys.metadataKey,
      TRANSFER_UUID,
    );
    const encryptedChunks: Uint8Array[] = [];
    for await (const chunk of encryptChunks(payload, {
      payloadKey: senderKeys.payloadKey,
      transferUuid: TRANSFER_UUID,
    })) {
      encryptedChunks.push(chunk.ciphertext);
    }

    // Recipient unwraps MTK using their private key and decrypts everything
    const unwrappedMtk = await unwrapMtkForRecipient(
      wrapped.wrappedMtk,
      wrapped.ephemeralPublicKey,
      recipient.privateKeyPkcs8,
      TRANSFER_UUID,
    );
    expect(unwrappedMtk.byteLength).toBe(MTK_BYTES);
    assertBytesEqual(unwrappedMtk, mtk);

    const recipientKeys = await deriveTransferKeys(unwrappedMtk, TRANSFER_UUID);
    const decMeta = await decryptMetadata(
      encMeta,
      recipientKeys.metadataKey,
      TRANSFER_UUID,
    );
    expect(decMeta).toEqual(metadata);

    const decPayload = await collectDecryptedBytes(
      decryptChunks(encryptedChunks, {
        payloadKey: recipientKeys.payloadKey,
        transferUuid: TRANSFER_UUID,
        expectedChunkCount: decMeta.chunkCount,
      }),
    );
    assertBytesEqual(decPayload, payload);
  });

  it("rejects wrong recipient private key and wrong transferUuid AAD/salt", async () => {
    const recipient = await generateIdentityKeyPair();
    const attacker = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const wrapped = await wrapMtkForRecipient(
      mtk,
      recipient.publicKey,
      TRANSFER_UUID,
    );

    await expect(
      unwrapMtkForRecipient(
        wrapped.wrappedMtk,
        wrapped.ephemeralPublicKey,
        attacker.privateKeyPkcs8,
        TRANSFER_UUID,
      ),
    ).rejects.toThrow();

    await expect(
      unwrapMtkForRecipient(
        wrapped.wrappedMtk,
        wrapped.ephemeralPublicKey,
        recipient.privateKeyPkcs8,
        OTHER_TRANSFER_UUID,
      ),
    ).rejects.toThrow();
  });

  it("rejects 1-bit tampering in wrappedMtk (IV, ciphertext, tag) or ephemeralPublicKey", async () => {
    const recipient = await generateIdentityKeyPair();
    const mtk = generateMasterTransferKey();

    const wrapped = await wrapMtkForRecipient(
      mtk,
      recipient.publicKey,
      TRANSFER_UUID,
    );

    for (const offset of [0, 16, wrapped.wrappedMtk.byteLength - 1]) {
      await expect(
        unwrapMtkForRecipient(
          flipBit(wrapped.wrappedMtk, offset),
          wrapped.ephemeralPublicKey,
          recipient.privateKeyPkcs8,
          TRANSFER_UUID,
        ),
      ).rejects.toThrow();
    }

    await expect(
      unwrapMtkForRecipient(
        wrapped.wrappedMtk,
        flipBit(wrapped.ephemeralPublicKey, 5),
        recipient.privateKeyPkcs8,
        TRANSFER_UUID,
      ),
    ).rejects.toThrow();
  });
});
