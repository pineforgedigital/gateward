import { canonicalJsonStringify } from "@/lib/audit/governance";
import { decodeBase64Url } from "@/lib/crypto";

export const RECEIPT_VERSION = "gateward-receipt-v1";
export const ROOM_RECEIPT_VERSION = "gateward-room-receipt-v1";
export const ATTESTATION_RECEIPT_VERSION = "gateward-attestation-v1";
export const STANDARD_ATTESTATION_STATEMENT =
  "I confirm that I decrypted and reviewed the payload whose SHA-256 digest is recorded in this receipt.";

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

export interface RoomShreddingReceipt {
  readonly version: typeof ROOM_RECEIPT_VERSION;
  readonly room_id: string;
  readonly status: "active" | "expired" | "burned";
  readonly created_at: string;
  readonly burned_at: string | null;
  readonly storage_purged_at: string | null;
  readonly item_count: number;
  readonly chunks_purged: boolean;
  readonly envelopes_purged: boolean;
  readonly audit_event_hashes: readonly string[];
  readonly issued_at: string;
  readonly key_id: string;
}

export interface TransferAttestationReceipt {
  readonly version: typeof ATTESTATION_RECEIPT_VERSION;
  readonly transfer_id: string;
  readonly payload_sha256_hex: string;
  readonly statement_text: string;
  readonly signer_label: string | null;
  readonly attested_at: string;
  readonly issued_at: string;
  readonly key_id: string;
  readonly attestation_step?: number;
  readonly required_attestation_count?: number;
  readonly previous_attestation_hash?: string | null;
  readonly signature_sha256_hex?: string;
  readonly signature_mode?: "drawn" | "typed";
}

export type AnyShreddingReceipt =
  | TransferShreddingReceipt
  | RoomShreddingReceipt
  | TransferAttestationReceipt;

export interface SignedTransferReceiptEnvelope {
  readonly receipt: TransferShreddingReceipt;
  readonly algorithm: "Ed25519";
  readonly key_id: string;
  readonly public_key: string;
  readonly signature: string;
}

export interface SignedRoomReceiptEnvelope {
  readonly receipt: RoomShreddingReceipt;
  readonly algorithm: "Ed25519";
  readonly key_id: string;
  readonly public_key: string;
  readonly signature: string;
}

export interface SignedAttestationEnvelope {
  readonly receipt: TransferAttestationReceipt;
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
  readonly roomId?: string;
  readonly payloadSha256Hex?: string;
  readonly signatureSha256Hex?: string;
  readonly signatureMode?: "drawn" | "typed";
  readonly attestedAt?: string;
  readonly receiptType?: "transfer" | "room" | "attestation";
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
  receipt: AnyShreddingReceipt,
): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(
    `${receipt.version}\n${canonicalJsonStringify(receipt)}`,
  );
}

export function buildRoomReceiptSigningInput(
  receipt: RoomShreddingReceipt,
): Uint8Array<ArrayBuffer> {
  return buildReceiptSigningInput(receipt);
}

/**
 * Computes the deterministic lowercase SHA-256 hex digest of a signed attestation
 * envelope so multi-party sequential attestations can form a verifiable link chain.
 */
export async function computeAttestationEnvelopeHash(
  envelope: SignedAttestationEnvelope,
): Promise<string> {
  const canonicalBytes = utf8Encoder.encode(canonicalJsonStringify(envelope));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", canonicalBytes);
  return bytesToLowerHex(digest);
}

/**
 * Verifies a signed Gateward Transfer or Exchange Room shredding receipt strictly
 * offline using native Web Crypto Ed25519.
 */
export async function verifySignedReceipt(
  envelope: unknown,
  overridePublicKeyB64u?: string | null,
): Promise<ReceiptVerificationResult> {
  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) {
    return { valid: false, reason: "Receipt envelope must be a JSON object." };
  }

  const obj = envelope as Partial<{
    receipt: AnyShreddingReceipt;
    algorithm: string;
    key_id: string;
    public_key: string;
    signature: string;
  }>;
  if (obj.algorithm !== "Ed25519") {
    return { valid: false, reason: "Unsupported signature algorithm (expected Ed25519)." };
  }
  if (!obj.receipt || typeof obj.receipt !== "object") {
    return { valid: false, reason: "Missing receipt payload object." };
  }
  const version = obj.receipt.version;
  if (
    version !== RECEIPT_VERSION &&
    version !== ROOM_RECEIPT_VERSION &&
    version !== ATTESTATION_RECEIPT_VERSION
  ) {
    return {
      valid: false,
      reason: `Unsupported receipt version (expected ${RECEIPT_VERSION}, ${ROOM_RECEIPT_VERSION}, or ${ATTESTATION_RECEIPT_VERSION}).`,
    };
  }
  const receiptType: "transfer" | "room" | "attestation" =
    version === ROOM_RECEIPT_VERSION
      ? "room"
      : version === ATTESTATION_RECEIPT_VERSION
        ? "attestation"
        : "transfer";
  const targetTransferId =
    receiptType !== "room" && "transfer_id" in obj.receipt
      ? obj.receipt.transfer_id
      : undefined;
  const targetRoomId =
    receiptType === "room" && "room_id" in obj.receipt
      ? obj.receipt.room_id
      : undefined;
  const payloadSha256Hex =
    receiptType === "attestation" && "payload_sha256_hex" in obj.receipt
      ? obj.receipt.payload_sha256_hex
      : undefined;
  const signatureSha256Hex =
    receiptType === "attestation" &&
    "signature_sha256_hex" in obj.receipt &&
    typeof obj.receipt.signature_sha256_hex === "string"
      ? obj.receipt.signature_sha256_hex
      : undefined;
  const signatureMode =
    receiptType === "attestation" &&
    "signature_mode" in obj.receipt &&
    (obj.receipt.signature_mode === "drawn" ||
      obj.receipt.signature_mode === "typed")
      ? obj.receipt.signature_mode
      : undefined;
  const attestedAt =
    receiptType === "attestation" && "attested_at" in obj.receipt
      ? obj.receipt.attested_at
      : undefined;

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
        ...(targetTransferId ? { transferId: targetTransferId } : {}),
        ...(targetRoomId ? { roomId: targetRoomId } : {}),
        ...(payloadSha256Hex ? { payloadSha256Hex } : {}),
        ...(attestedAt ? { attestedAt } : {}),
        receiptType,
        reason: "Ed25519 signature verification failed (receipt contents or key tampered).",
      };
    }

    return {
      valid: true,
      keyId: obj.key_id,
      ...(targetTransferId ? { transferId: targetTransferId } : {}),
      ...(targetRoomId ? { roomId: targetRoomId } : {}),
      ...(payloadSha256Hex ? { payloadSha256Hex } : {}),
      ...(signatureSha256Hex ? { signatureSha256Hex } : {}),
      ...(signatureMode ? { signatureMode } : {}),
      ...(attestedAt ? { attestedAt } : {}),
      receiptType,
    };
  } catch {
    return { valid: false, reason: "Ed25519 verification error." };
  }
}
