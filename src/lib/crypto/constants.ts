export const CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB (5,242,880 bytes)
export const MTK_BYTES = 32; // 256-bit Master Transfer Key
export const AES_GCM_IV_BYTES = 12; // 96-bit IV
export const AES_GCM_TAG_BYTES = 16; // 128-bit GCM auth tag
export const AES_GCM_TAG_BITS = 128;
export const AES_GCM_OVERHEAD_BYTES = AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES; // 28 bytes

export const HKDF_INFO_METADATA = "gateward-v1-metadata";
export const HKDF_INFO_PAYLOAD = "gateward-v1-payload";

export const MAX_CHUNK_INDEX = 0xffff_ffff;

export type GatewardCryptoErrorCode =
  | "INVALID_KEY"
  | "INVALID_ENCODING"
  | "INVALID_TRANSFER_ID"
  | "INVALID_METADATA"
  | "INVALID_CHUNK"
  | "TRUNCATED_STREAM"
  | "EXTRA_CHUNKS";

/**
 * Typed error raised for invalid inputs, framing violations, or authentication failures.
 */
export class GatewardCryptoError extends Error {
  readonly code: GatewardCryptoErrorCode;

  constructor(code: GatewardCryptoErrorCode, message: string) {
    super(message);
    this.name = "GatewardCryptoError";
    this.code = code;
  }
}

export const textEncoder = new TextEncoder();
export const textDecoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Returns a Uint8Array backed by a concrete ArrayBuffer (zero-copy when already ArrayBuffer-backed)
 * to satisfy strict TypeScript Web Crypto BufferSource typing.
 */
export function toBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

/**
 * Validates that a transfer UUID identifier is a non-empty string for salt/AAD binding.
 */
export function assertTransferUuid(transferUuid: string): void {
  if (typeof transferUuid !== "string" || transferUuid.trim().length === 0) {
    throw new GatewardCryptoError(
      "INVALID_TRANSFER_ID",
      "transferUuid must be a non-empty string.",
    );
  }
}

/**
 * Generates a fresh cryptographically random 96-bit AES-GCM IV.
 */
export function generateAesGcmIv(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
}

/**
 * Encrypts plaintext bytes with AES-256-GCM and packs `[12B IV][ciphertext][16B GCM tag]`.
 */
export async function encryptAesGcm(
  key: CryptoKey,
  plaintext: Uint8Array,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = generateAesGcmIv();
  const encryptedBuffer = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData,
      tagLength: AES_GCM_TAG_BITS,
    },
    key,
    toBufferSource(plaintext),
  );

  const encryptedBytes = new Uint8Array(encryptedBuffer);
  const packed = new Uint8Array(iv.byteLength + encryptedBytes.byteLength);
  packed.set(iv, 0);
  packed.set(encryptedBytes, iv.byteLength);
  return packed;
}

/**
 * Unpacks `[12B IV][ciphertext][16B GCM tag]` and decrypts/authenticates with AES-256-GCM.
 */
export async function decryptAesGcm(
  key: CryptoKey,
  wireBlob: Uint8Array,
  additionalData: Uint8Array<ArrayBuffer>,
  errorCode: GatewardCryptoErrorCode,
  label: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (wireBlob.byteLength < AES_GCM_OVERHEAD_BYTES) {
    throw new GatewardCryptoError(
      errorCode,
      `${label} is shorter than minimum AES-GCM wire overhead (${AES_GCM_OVERHEAD_BYTES} bytes).`,
    );
  }

  const iv = toBufferSource(wireBlob.subarray(0, AES_GCM_IV_BYTES));
  const ciphertextWithTag = toBufferSource(wireBlob.subarray(AES_GCM_IV_BYTES));

  const plaintextBuffer = await globalThis.crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData,
      tagLength: AES_GCM_TAG_BITS,
    },
    key,
    ciphertextWithTag,
  );

  return new Uint8Array(plaintextBuffer);
}
