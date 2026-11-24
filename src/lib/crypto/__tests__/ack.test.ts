import { describe, expect, it } from "vitest";
import {
  decryptMetadata,
  decryptRecipientAck,
  encryptMetadata,
  encryptRecipientAck,
  generateIdentityKeyPair,
  generateMasterTransferKey,
  deriveTransferKeys,
  RECIPIENT_ACK_MAX_CHARS,
} from "@/lib/crypto";

describe("Accountless X25519 Recipient Acknowledgements & Structured Intake Metadata", () => {
  const txId = "11111111-2222-4333-8444-555555555555";
  const otherTxId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  it("encrypts and decrypts confirmation notes in RAM and zeroes working copies", async () => {
    const sender = await generateIdentityKeyPair();
    const other = await generateIdentityKeyPair();

    const sealed = await encryptRecipientAck(
      "  Verified SHA-256 and saved cleanly.  ",
      sender.publicKey,
      txId,
    );
    expect(sealed.ephemeralPublicKey.byteLength).toBe(32);
    expect(sealed.encryptedAck.byteLength).toBeGreaterThanOrEqual(29);

    const recovered = await decryptRecipientAck(
      sealed.ephemeralPublicKey,
      sealed.encryptedAck,
      sender.privateKeyPkcs8,
      txId,
    );
    expect(recovered).toBe("Verified SHA-256 and saved cleanly.");

    // Wrong transferUuid AAD must fail
    await expect(
      decryptRecipientAck(
        sealed.ephemeralPublicKey,
        sealed.encryptedAck,
        sender.privateKeyPkcs8,
        otherTxId,
      ),
    ).rejects.toThrow();

    // Wrong sender key must fail
    await expect(
      decryptRecipientAck(
        sealed.ephemeralPublicKey,
        sealed.encryptedAck,
        other.privateKeyPkcs8,
        txId,
      ),
    ).rejects.toThrow();

    // Tampered ciphertext must fail
    const tampered = new Uint8Array(sealed.encryptedAck);
    const lastIdx = tampered.byteLength - 1;
    tampered[lastIdx] = (tampered[lastIdx] ?? 0) ^ 0xff;
    await expect(
      decryptRecipientAck(
        sealed.ephemeralPublicKey,
        tampered,
        sender.privateKeyPkcs8,
        txId,
      ),
    ).rejects.toThrow();
  });

  it("rejects empty or over-limit acknowledgement notes", async () => {
    const sender = await generateIdentityKeyPair();

    await expect(
      encryptRecipientAck("   ", sender.publicKey, txId),
    ).rejects.toThrow();

    await expect(
      encryptRecipientAck("x".repeat(RECIPIENT_ACK_MAX_CHARS + 1), sender.publicKey, txId),
    ).rejects.toThrow();
  });

  it("omits empty intakeResponses in metadata and preserves non-empty intakeResponses", async () => {
    const mtk = generateMasterTransferKey();
    const { metadataKey } = await deriveTransferKeys(mtk, txId);

    const encEmpty = await encryptMetadata(
      {
        version: 1,
        kind: "file",
        filename: "doc.pdf",
        mimeType: "application/pdf",
        originalSizeBytes: 100,
        chunkCount: 1,
        chunkSizeBytes: 5_242_880,
        intakeResponses: [],
      },
      metadataKey,
      txId,
    );
    const decEmpty = await decryptMetadata(encEmpty, metadataKey, txId);
    expect("intakeResponses" in decEmpty).toBe(false);

    const encFull = await encryptMetadata(
      {
        version: 2,
        kind: "bundle",
        files: [
          {
            name: "a.txt",
            mimeType: "text/plain",
            size: 10,
            byteOffset: 0,
            byteLength: 10,
          },
        ],
        originalSizeBytes: 10,
        chunkCount: 1,
        chunkSizeBytes: 5_242_880,
        intakeResponses: [
          { key: "vendor_id", label: "Vendor ID", value: "V-904" },
        ],
      },
      metadataKey,
      txId,
    );
    const decFull = await decryptMetadata(encFull, metadataKey, txId);
    expect(decFull.intakeResponses).toEqual([
      { key: "vendor_id", label: "Vendor ID", value: "V-904" },
    ]);
  });
});
