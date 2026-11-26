import {
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textDecoder,
  textEncoder,
  toBufferSource,
} from "./constants";

export const TRANSFER_LABEL_MAX_CHARS = 120;
export const TRANSFER_NOTE_MAX_CHARS = 500;
export const TRANSFER_MAX_TAGS = 5;
export const TRANSFER_TAG_MAX_CHARS = 32;
export const TRANSFER_LABEL_AAD_PREFIX = "gateward-v1-transfer-label";
export const BATCH_LABEL_AAD_PREFIX = "gateward-v1-batch-label";

export interface TransferLabelPayload {
  version: 1;
  label: string;
  note?: string;
  tags?: string[];
}

function normalizeLabelPayload(
  input: Omit<TransferLabelPayload, "version"> & { version?: 1 },
): TransferLabelPayload {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer label payload must be a JSON object.",
    );
  }
  if (input.version !== undefined && input.version !== 1) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Unsupported transfer label version.",
    );
  }

  const label = typeof input.label === "string" ? input.label.trim() : "";
  if (label.length === 0 || label.length > TRANSFER_LABEL_MAX_CHARS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Label must be 1 to ${TRANSFER_LABEL_MAX_CHARS} characters.`,
    );
  }

  let note: string | undefined;
  if (input.note !== undefined) {
    if (typeof input.note !== "string") {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Transfer note must be a string.",
      );
    }
    const trimmedNote = input.note.trim();
    if (trimmedNote.length > TRANSFER_NOTE_MAX_CHARS) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        `Note must be ${TRANSFER_NOTE_MAX_CHARS} characters or fewer.`,
      );
    }
    if (trimmedNote.length > 0) {
      note = trimmedNote;
    }
  }

  let tags: string[] | undefined;
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags)) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Transfer tags must be an array of strings.",
      );
    }
    const normalizedTags: string[] = [];
    const seen = new Set<string>();
    for (const rawTag of input.tags) {
      if (typeof rawTag !== "string") {
        throw new GatewardCryptoError(
          "INVALID_METADATA",
          "Each transfer tag must be a string.",
        );
      }
      const trimmedTag = rawTag.trim();
      if (trimmedTag.length === 0) continue;
      if (trimmedTag.length > TRANSFER_TAG_MAX_CHARS) {
        throw new GatewardCryptoError(
          "INVALID_METADATA",
          `Each tag must be ${TRANSFER_TAG_MAX_CHARS} characters or fewer.`,
        );
      }
      const lower = trimmedTag.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        normalizedTags.push(trimmedTag);
      }
    }
    if (normalizedTags.length > TRANSFER_MAX_TAGS) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        `A maximum of ${TRANSFER_MAX_TAGS} tags is allowed.`,
      );
    }
    if (normalizedTags.length > 0) {
      tags = normalizedTags;
    }
  }

  return {
    version: 1,
    label,
    ...(note !== undefined ? { note } : {}),
    ...(tags !== undefined ? { tags } : {}),
  };
}

/**
 * Builds AES-256-GCM AAD binding an encrypted private label to both transfer UUID
 * and owner user ID so ciphertexts cannot be swapped across rows or accounts.
 */
export function buildTransferLabelAad(
  transferUuid: string,
  ownerUserId: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(transferUuid);
  if (typeof ownerUserId !== "string" || ownerUserId.trim().length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "ownerUserId must be a non-empty string.",
    );
  }
  return toBufferSource(
    textEncoder.encode(
      `${TRANSFER_LABEL_AAD_PREFIX}|${transferUuid}|${ownerUserId}`,
    ),
  );
}

/**
 * Encrypts a private transfer label, note, and tag list with the owner's non-extractable KEK.
 */
export async function encryptTransferLabel(
  payload: TransferLabelPayload,
  kek: CryptoKey,
  transferUuid: string,
  ownerUserId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const normalized = normalizeLabelPayload(payload);
  const aad = buildTransferLabelAad(transferUuid, ownerUserId);
  const plaintext = textEncoder.encode(JSON.stringify(normalized));
  return encryptAesGcm(kek, plaintext, aad);
}

/**
 * Decrypts and validates a KEK-encrypted private transfer label blob.
 */
export async function decryptTransferLabel(
  ciphertextBlob: Uint8Array,
  kek: CryptoKey,
  transferUuid: string,
  ownerUserId: string,
): Promise<TransferLabelPayload> {
  const aad = buildTransferLabelAad(transferUuid, ownerUserId);
  let plaintext: Uint8Array<ArrayBuffer>;
  try {
    plaintext = await decryptAesGcm(
      kek,
      ciphertextBlob,
      aad,
      "INVALID_METADATA",
      "Transfer label",
    );
  } catch (error) {
    if (error instanceof GatewardCryptoError) throw error;
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Failed to decrypt transfer label with the current vault key.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(plaintext));
  } catch {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Decrypted transfer label is not valid UTF-8 JSON.",
    );
  }

  return normalizeLabelPayload(parsed as TransferLabelPayload);
}

/**
 * Builds AES-256-GCM AAD binding an encrypted batch label to both batch UUID
 * and creator user ID so ciphertexts cannot be swapped across rows or accounts.
 */
export function buildBatchLabelAad(
  batchUuid: string,
  ownerUserId: string,
): Uint8Array<ArrayBuffer> {
  assertTransferUuid(batchUuid);
  if (typeof ownerUserId !== "string" || ownerUserId.trim().length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "ownerUserId must be a non-empty string.",
    );
  }
  return toBufferSource(
    textEncoder.encode(`${BATCH_LABEL_AAD_PREFIX}|${batchUuid}|${ownerUserId}`),
  );
}

/**
 * Encrypts a private bulk dispatch batch label with the creator's non-extractable KEK.
 */
export async function encryptBatchLabel(
  payload: TransferLabelPayload,
  kek: CryptoKey,
  batchUuid: string,
  ownerUserId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const normalized = normalizeLabelPayload(payload);
  const aad = buildBatchLabelAad(batchUuid, ownerUserId);
  const plaintext = textEncoder.encode(JSON.stringify(normalized));
  return encryptAesGcm(kek, plaintext, aad);
}

/**
 * Decrypts and validates a KEK-encrypted private batch label blob.
 */
export async function decryptBatchLabel(
  ciphertextBlob: Uint8Array,
  kek: CryptoKey,
  batchUuid: string,
  ownerUserId: string,
): Promise<TransferLabelPayload> {
  const aad = buildBatchLabelAad(batchUuid, ownerUserId);
  let plaintext: Uint8Array<ArrayBuffer>;
  try {
    plaintext = await decryptAesGcm(
      kek,
      ciphertextBlob,
      aad,
      "INVALID_METADATA",
      "Batch label",
    );
  } catch (error) {
    if (error instanceof GatewardCryptoError) throw error;
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Failed to decrypt batch label with the current vault key.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(plaintext));
  } catch {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Decrypted batch label is not valid UTF-8 JSON.",
    );
  }

  return normalizeLabelPayload(parsed as TransferLabelPayload);
}
