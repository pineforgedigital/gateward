import {
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textDecoder,
  textEncoder,
} from "./constants";

export type TransferKind = "secret" | "file";

export interface TransferMetadata {
  version: 1;
  kind: TransferKind;
  filename?: string;
  mimeType: string;
  originalSizeBytes: number;
  chunkCount: number;
  chunkSizeBytes: number;
}

function validateTransferMetadata(value: unknown): TransferMetadata {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata must be a JSON object.",
    );
  }

  const record = value as Record<string, unknown>;
  if (record.version !== 1) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Unsupported transfer metadata version.",
    );
  }
  if (record.kind !== "secret" && record.kind !== "file") {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata kind must be 'secret' or 'file'.",
    );
  }
  if (
    record.filename !== undefined &&
    typeof record.filename !== "string"
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata filename must be a string when present.",
    );
  }
  if (typeof record.mimeType !== "string") {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata mimeType must be a string.",
    );
  }
  if (
    typeof record.originalSizeBytes !== "number" ||
    !Number.isSafeInteger(record.originalSizeBytes) ||
    record.originalSizeBytes < 0
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata originalSizeBytes must be a non-negative safe integer.",
    );
  }
  if (
    typeof record.chunkCount !== "number" ||
    !Number.isSafeInteger(record.chunkCount) ||
    record.chunkCount < 1
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata chunkCount must be a positive safe integer.",
    );
  }
  if (
    typeof record.chunkSizeBytes !== "number" ||
    !Number.isSafeInteger(record.chunkSizeBytes) ||
    record.chunkSizeBytes < 1
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata chunkSizeBytes must be a positive safe integer.",
    );
  }

  const normalized: TransferMetadata = {
    version: 1,
    kind: record.kind,
    mimeType: record.mimeType,
    originalSizeBytes: record.originalSizeBytes,
    chunkCount: record.chunkCount,
    chunkSizeBytes: record.chunkSizeBytes,
  };

  if (record.filename !== undefined) {
    normalized.filename = record.filename;
  }

  return normalized;
}

/**
 * Encrypts transfer metadata JSON with `metadataKey` using AES-256-GCM and `transferUuid` as AAD.
 * Wire format: `[12B IV][ciphertext][16B GCM tag]`.
 */
export async function encryptMetadata(
  metadata: TransferMetadata,
  metadataKey: CryptoKey,
  transferUuid: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(transferUuid);
  const validated = validateTransferMetadata(metadata);
  const plaintext = textEncoder.encode(JSON.stringify(validated));
  const aad = textEncoder.encode(transferUuid);

  return encryptAesGcm(metadataKey, plaintext, aad);
}

/**
 * Decrypts and validates `[12B IV][ciphertext][16B GCM tag]` metadata using `metadataKey`
 * and `transferUuid` as AAD.
 */
export async function decryptMetadata(
  encryptedBlob: Uint8Array,
  metadataKey: CryptoKey,
  transferUuid: string,
): Promise<TransferMetadata> {
  assertTransferUuid(transferUuid);
  const aad = textEncoder.encode(transferUuid);

  const plaintext = await decryptAesGcm(
    metadataKey,
    encryptedBlob,
    aad,
    "INVALID_METADATA",
    "Encrypted metadata",
  );

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(plaintext));
  } catch {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Decrypted metadata is not valid UTF-8 JSON.",
    );
  }

  return validateTransferMetadata(parsed);
}
