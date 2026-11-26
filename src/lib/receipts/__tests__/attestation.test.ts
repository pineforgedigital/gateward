import { describe, expect, it } from "vitest";
import {
  computeBlobSha256Hex,
  computeBundleAttestationSha256Hex,
  computeBytesSha256Hex,
} from "@/lib/crypto";
import { signTransferAttestation } from "@/lib/receipts/ed25519";
import {
  ATTESTATION_RECEIPT_VERSION,
  STANDARD_ATTESTATION_STATEMENT,
  verifySignedReceipt,
} from "@/lib/receipts/verify";
import {
  createAttestToken,
  verifyAttestToken,
} from "@/lib/transfers/attest-token";

describe("Cryptographic Client Attestation & Tokens", () => {
  it("computes deterministic SHA-256 digests for bytes, blobs, and ordered multi-file bundles", async () => {
    const alpha = new Uint8Array(new TextEncoder().encode("alpha-payload"));
    const beta = new Uint8Array(new TextEncoder().encode("beta-payload"));

    const alphaHex = await computeBytesSha256Hex(alpha);
    expect(alphaHex).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeBlobSha256Hex(new Blob([alpha]))).toBe(alphaHex);

    const combined = new Uint8Array(alpha.byteLength + beta.byteLength);
    combined.set(alpha, 0);
    combined.set(beta, alpha.byteLength);

    const singleDigest = await computeBundleAttestationSha256Hex({
      files: [
        {
          name: "alpha.txt",
          size: alpha.byteLength,
          mimeType: "text/plain",
          byteOffset: 0,
          byteLength: alpha.byteLength,
        },
      ],
      chunks: [alpha],
    });
    expect(singleDigest).toBe(alphaHex);

    const bundleDigest = await computeBundleAttestationSha256Hex({
      files: [
        {
          name: "alpha.txt",
          size: alpha.byteLength,
          mimeType: "text/plain",
          byteOffset: 0,
          byteLength: alpha.byteLength,
        },
        {
          name: "beta.txt",
          size: beta.byteLength,
          mimeType: "text/plain",
          byteOffset: alpha.byteLength,
          byteLength: beta.byteLength,
        },
      ],
      chunks: [combined],
    });
    expect(bundleDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(bundleDigest).not.toBe(alphaHex);

    // Reordering entries must produce a different bundle digest.
    const reorderedDigest = await computeBundleAttestationSha256Hex({
      files: [
        {
          name: "beta.txt",
          size: beta.byteLength,
          mimeType: "text/plain",
          byteOffset: alpha.byteLength,
          byteLength: beta.byteLength,
        },
        {
          name: "alpha.txt",
          size: alpha.byteLength,
          mimeType: "text/plain",
          byteOffset: 0,
          byteLength: alpha.byteLength,
        },
      ],
      chunks: [combined],
    });
    expect(reorderedDigest).not.toBe(bundleDigest);
  });

  it("signs and offline-verifies gateward-attestation-v1 receipts and rejects tampering", async () => {
    const digestHex = "a".repeat(64);
    const envelope = await signTransferAttestation({
      version: ATTESTATION_RECEIPT_VERSION,
      transfer_id: "11111111-1111-4111-8111-111111111111",
      payload_sha256_hex: digestHex,
      statement_text: STANDARD_ATTESTATION_STATEMENT,
      signer_label: "Jane Doe, CPA",
      attested_at: "2026-11-25T12:00:00.000Z",
      issued_at: "2026-11-25T12:00:01.000Z",
    });

    const verified = await verifySignedReceipt(envelope);
    expect(verified).toMatchObject({
      valid: true,
      receiptType: "attestation",
      transferId: "11111111-1111-4111-8111-111111111111",
      payloadSha256Hex: digestHex,
      attestedAt: "2026-11-25T12:00:00.000Z",
      keyId: envelope.key_id,
    });

    const tampered = {
      ...envelope,
      receipt: {
        ...envelope.receipt,
        payload_sha256_hex: "b".repeat(64),
      },
    };
    const badResult = await verifySignedReceipt(tampered);
    expect(badResult.valid).toBe(false);
  });

  it("validates short-lived HMAC attest_token bound to transferId", () => {
    const txA = "11111111-1111-4111-8111-111111111111";
    const txB = "22222222-2222-4222-8222-222222222222";
    const secret = "unit-test-attest-pepper-secret-00000001";
    const nowSec = 1_800_000_000;

    const token = createAttestToken(txA, {
      nowSec,
      ttlSeconds: 300,
      secret,
    });

    expect(verifyAttestToken(token, txA, { nowSec: nowSec + 100, secret })).toBe(
      true,
    );
    expect(verifyAttestToken(token, txB, { nowSec: nowSec + 100, secret })).toBe(
      false,
    );
    expect(verifyAttestToken(token, txA, { nowSec: nowSec + 301, secret })).toBe(
      false,
    );
    expect(verifyAttestToken(`${token}x`, txA, { nowSec, secret })).toBe(false);
  });
});
