import { describe, expect, it } from "vitest";
import {
  computeBytesSha256Hex,
  decryptAttestationSignature,
  encryptAttestationSignature,
  generateIdentityKeyPair,
} from "@/lib/crypto";
import { signTransferAttestation } from "@/lib/receipts/ed25519";
import {
  ATTESTATION_RECEIPT_VERSION,
  STANDARD_ATTESTATION_STATEMENT,
  verifySignedReceipt,
} from "@/lib/receipts/verify";

const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0xde, 0xad, 0xbe, 0xef,
]);

describe("Zero-knowledge attestation visual signature envelopes & receipts", () => {
  it("encrypts PNG stamp to sender X25519 key, binds AAD to transferId & sig SHA-256, and decrypts cleanly", async () => {
    const senderKeys = await generateIdentityKeyPair();
    const transferUuid = "11111111-1111-4111-8111-111111111111";
    const otherTransferUuid = "22222222-2222-4222-8222-222222222222";
    const sigSha = await computeBytesSha256Hex(SAMPLE_PNG);

    const encrypted = await encryptAttestationSignature(
      SAMPLE_PNG,
      senderKeys.publicKey,
      transferUuid,
      sigSha,
    );

    const decrypted = await decryptAttestationSignature(
      encrypted.ephemeralPublicKey,
      encrypted.encryptedSignature,
      senderKeys.privateKeyPkcs8,
      transferUuid,
      sigSha,
    );
    expect(decrypted).toEqual(SAMPLE_PNG);

    // Wrong transfer UUID must fail AAD check
    await expect(
      decryptAttestationSignature(
        encrypted.ephemeralPublicKey,
        encrypted.encryptedSignature,
        senderKeys.privateKeyPkcs8,
        otherTransferUuid,
        sigSha,
      ),
    ).rejects.toThrow();

    // Wrong signature SHA-256 must fail AAD check
    await expect(
      decryptAttestationSignature(
        encrypted.ephemeralPublicKey,
        encrypted.encryptedSignature,
        senderKeys.privateKeyPkcs8,
        transferUuid,
        "b".repeat(64),
      ),
    ).rejects.toThrow();

    // Tampered ciphertext must fail GCM authentication
    const tamperedCipher = new Uint8Array(encrypted.encryptedSignature);
    tamperedCipher[tamperedCipher.length - 1] =
      (tamperedCipher[tamperedCipher.length - 1] ?? 0) ^ 0xff;
    await expect(
      decryptAttestationSignature(
        encrypted.ephemeralPublicKey,
        tamperedCipher,
        senderKeys.privateKeyPkcs8,
        transferUuid,
        sigSha,
      ),
    ).rejects.toThrow();
  });

  it("signs and verifies both legacy and visually-stamped gateward-attestation-v1 receipts", async () => {
    const payloadSha = "a".repeat(64);
    const sigSha = await computeBytesSha256Hex(SAMPLE_PNG);

    const legacyEnvelope = await signTransferAttestation({
      version: ATTESTATION_RECEIPT_VERSION,
      transfer_id: "11111111-1111-4111-8111-111111111111",
      payload_sha256_hex: payloadSha,
      statement_text: STANDARD_ATTESTATION_STATEMENT,
      signer_label: "Legacy Recipient",
      attested_at: "2026-11-29T12:00:00.000Z",
      issued_at: "2026-11-29T12:00:01.000Z",
    });
    expect("signature_sha256_hex" in legacyEnvelope.receipt).toBe(false);
    const legacyResult = await verifySignedReceipt(legacyEnvelope);
    expect(legacyResult.valid).toBe(true);
    expect(legacyResult.signatureSha256Hex).toBeUndefined();

    const stampedEnvelope = await signTransferAttestation({
      version: ATTESTATION_RECEIPT_VERSION,
      transfer_id: "11111111-1111-4111-8111-111111111111",
      payload_sha256_hex: payloadSha,
      statement_text: STANDARD_ATTESTATION_STATEMENT,
      signer_label: "Jane Doe, Partner",
      attested_at: "2026-11-29T12:00:00.000Z",
      issued_at: "2026-11-29T12:00:01.000Z",
      signature_sha256_hex: sigSha,
      signature_mode: "drawn",
    });

    const stampedResult = await verifySignedReceipt(stampedEnvelope);
    expect(stampedResult).toMatchObject({
      valid: true,
      receiptType: "attestation",
      payloadSha256Hex: payloadSha,
      signatureSha256Hex: sigSha,
      signatureMode: "drawn",
    });

    const tamperedSigHash = {
      ...stampedEnvelope,
      receipt: {
        ...stampedEnvelope.receipt,
        signature_sha256_hex: "f".repeat(64),
      },
    };
    expect((await verifySignedReceipt(tamperedSigHash)).valid).toBe(false);
  });
});
