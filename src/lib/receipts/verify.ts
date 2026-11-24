import { canonicalJsonStringify } from "@/lib/audit/governance";
import { decodeBase64Url } from "@/lib/crypto";

export const RECEIPT_VERSION = "gateward-receipt-v1";

export interface TransferShreddingReceipt {
  readonly version: typeof RECEIPT_VERSION;
  readonly transfer_id: string;
  readonly direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  readonly status: "pending" | "active" | "expired" | "burned";
  readonly created_at: string;
  readonly revealed_at: string | null;
  readonly burned_at: string | null;
  readonly storage_purged_at: string | null;
  readonly chunk_count: number;
  readonly envelopes_purged: boolean;
  readonly audit_event_hashes: readonly string[];
  readonly issued_at: string;
  readonly key_id: string;
}

export interface SignedTransferReceiptEnvelope {
  readonly receipt: TransferShreddingReceipt;
  readonly algorithm: "Ed25519";
  readonly key_id: string;
  readonly public_key: string;
  readonly signature: string;
}

export interface ReceiptVerificationResult {
  readonly valid: boolean;
  readonly reason?: string;
  readonly keyId?: string;
  readonly transferId?: string;
}

const utf8Encoder = new TextEncoder();

function bytesToLowerHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Computes the canonical Ed25519 key identifier (`gw-ed25519-<16 hex chars>`).
 */
export async function computeReceiptKeyId(
  rawPublicKeyBytes: Uint8Array,
): Promise<string> {
  const copy = new Uint8Array(rawPublicKeyBytes.byteLength);
  copy.set(rawPublicKeyBytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return `gw-ed25519-${bytesToLowerHex(digest).slice(0, 16)}`;
}

/**
 * Deterministic canonical message bytes signed by Gateward's Ed25519 key.
 */
export function buildReceiptSigningInput(
  receipt: TransferShreddingReceipt,
): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(
    `${RECEIPT_VERSION}\n${canonicalJsonStringify(receipt)}`,
  );
}

/**
 * Verifies a signed Gateward shredding receipt strictly offline using native Web Crypto Ed25519.
 */
export async function verifySignedReceipt(
  envelope: unknown,
  overridePublicKeyB64u?: string | null,
): Promise<ReceiptVerificationResult> {
  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) {
    return { valid: false, reason: "Receipt envelope must be a JSON object." };
  }

  const obj = envelope as Partial<SignedTransferReceiptEnvelope>;
  if (obj.algorithm !== "Ed25519") {
    return { valid: false, reason: "Unsupported signature algorithm (expected Ed25519)." };
  }
  if (!obj.receipt || typeof obj.receipt !== "object") {
    return { valid: false, reason: "Missing receipt payload object." };
  }
  if (obj.receipt.version !== RECEIPT_VERSION) {
    return { valid: false, reason: `Unsupported receipt version (expected ${RECEIPT_VERSION}).` };
  }
  if (typeof obj.key_id !== "string" || obj.key_id !== obj.receipt.key_id) {
    return { valid: false, reason: "Envelope key_id does not match receipt.key_id." };
  }
  if (typeof obj.signature !== "string" || obj.signature.length === 0) {
    return { valid: false, reason: "Missing Ed25519 signature." };
  }

  const effectivePubB64u =
    overridePublicKeyB64u?.trim() ||
    (typeof obj.public_key === "string" ? obj.public_key.trim() : "");
  if (!effectivePubB64u) {
    return { valid: false, reason: "Missing Ed25519 public key." };
  }

  let pubBytes: Uint8Array<ArrayBuffer>;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    pubBytes = decodeBase64Url(effectivePubB64u);
    sigBytes = decodeBase64Url(obj.signature);
  } catch {
    return { valid: false, reason: "Invalid Base64URL encoding in public key or signature." };
  }

  if (pubBytes.byteLength !== 32) {
    return { valid: false, reason: "Ed25519 raw public key must be 32 bytes." };
  }
  if (sigBytes.byteLength !== 64) {
    return { valid: false, reason: "Ed25519 signature must be 64 bytes." };
  }

  const derivedKeyId = await computeReceiptKeyId(pubBytes);
  if (derivedKeyId !== obj.key_id) {
    return {
      valid: false,
      reason: `Public key ID mismatch (expected ${obj.key_id}, got ${derivedKeyId}).`,
    };
  }

  try {
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      "raw",
      pubBytes,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const signingInput = buildReceiptSigningInput(obj.receipt);
    const verified = await globalThis.crypto.subtle.verify(
      "Ed25519",
      cryptoKey,
      sigBytes,
      signingInput,
    );
    if (!verified) {
      return {
        valid: false,
        keyId: obj.key_id,
        transferId: obj.receipt.transfer_id,
        reason: "Ed25519 signature verification failed (receipt contents or key tampered).",
      };
    }

    return {
      valid: true,
      keyId: obj.key_id,
      transferId: obj.receipt.transfer_id,
    };
  } catch {
    return { valid: false, reason: "Ed25519 verification error." };
  }
}
