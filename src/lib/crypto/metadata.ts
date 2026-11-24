import {
  assertTransferUuid,
  CHUNK_SIZE_BYTES,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textDecoder,
  textEncoder,
} from "./constants";

export type TransferKind = "secret" | "file";

export const MAX_BUNDLE_FILES = 50;
export const MAX_BUNDLE_FILENAME_CHARS = 255;
export const MAX_INTAKE_FIELDS = 10;
export const MAX_INTAKE_KEY_CHARS = 40;
export const MAX_INTAKE_LABEL_CHARS = 100;
export const MAX_INTAKE_VALUE_CHARS = 1000;

export interface IntakeResponseEntry {
  key: string;
  label: string;
  value: string;
}

export interface TransferMetadataV1 {
  version: 1;
  kind: TransferKind;
  filename?: string;
  mimeType: string;
  originalSizeBytes: number;
  chunkCount: number;
  chunkSizeBytes: number;
  intakeResponses?: IntakeResponseEntry[];
}

export interface BundleFileEntry {
  name: string;
  mimeType: string;
  size: number;
  byteOffset: number;
  byteLength: number;
}

export interface TransferBundleMetadata {
  version: 2;
  kind: "bundle";
  files: BundleFileEntry[];
  originalSizeBytes: number;
  chunkCount: number;
  chunkSizeBytes: number;
  intakeResponses?: IntakeResponseEntry[];
}

export type TransferMetadata = TransferMetadataV1 | TransferBundleMetadata;

/**
 * Strips path prefixes, NUL/control bytes, and traversal segments from a filename.
 */
export function sanitizeBundleFilename(rawName: string): string {
  const withoutControls = rawName.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  const segments = withoutControls
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== "." && s !== "..");
  const basename = segments[segments.length - 1] ?? "unnamed-file";
  return basename.slice(0, MAX_BUNDLE_FILENAME_CHARS);
}

function assertSafeValidatedFilename(name: unknown): string {
  if (typeof name !== "string") {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle file name must be a string.",
    );
  }
  if (
    name.length === 0 ||
    name.length > MAX_BUNDLE_FILENAME_CHARS ||
    /[\u0000-\u001F\u007F]/.test(name) ||
    name.includes("/") ||
    name.includes("\\") ||
    name === "." ||
    name === ".."
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle file name contains unsafe path characters or invalid length.",
    );
  }
  return name;
}

const INTAKE_KEY_REGEX = /^[a-z0-9_]{1,40}$/;

function validateIntakeResponses(raw: unknown): IntakeResponseEntry[] {
  if (!Array.isArray(raw)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Metadata intakeResponses must be an array when present.",
    );
  }
  if (raw.length > MAX_INTAKE_FIELDS) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Metadata intakeResponses cannot exceed ${MAX_INTAKE_FIELDS} entries.`,
    );
  }

  const seenKeys = new Set<string>();
  const normalized: IntakeResponseEntry[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Each intakeResponse entry must be an object.",
      );
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.key !== "string" || !INTAKE_KEY_REGEX.test(rec.key)) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Each intakeResponse key must match /^[a-z0-9_]{1,40}$/.",
      );
    }
    if (seenKeys.has(rec.key)) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        `Duplicate intakeResponse key: ${rec.key}`,
      );
    }
    seenKeys.add(rec.key);

    if (typeof rec.label !== "string") {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Each intakeResponse label must be a string.",
      );
    }
    const trimmedLabel = rec.label.trim();
    if (
      trimmedLabel.length === 0 ||
      trimmedLabel.length > MAX_INTAKE_LABEL_CHARS
    ) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        `Each intakeResponse label must be between 1 and ${MAX_INTAKE_LABEL_CHARS} characters.`,
      );
    }

    if (
      typeof rec.value !== "string" ||
      rec.value.length > MAX_INTAKE_VALUE_CHARS
    ) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        `Each intakeResponse value must be a string of at most ${MAX_INTAKE_VALUE_CHARS} characters.`,
      );
    }

    normalized.push({
      key: rec.key,
      label: trimmedLabel,
      value: rec.value,
    });
  }

  return normalized;
}

function validateV1Metadata(record: Record<string, unknown>): TransferMetadataV1 {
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

  const normalized: TransferMetadataV1 = {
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

  if (record.intakeResponses !== undefined) {
    const validatedIntake = validateIntakeResponses(record.intakeResponses);
    if (validatedIntake.length > 0) {
      normalized.intakeResponses = validatedIntake;
    }
  }

  return normalized;
}

function validateV2BundleMetadata(
  record: Record<string, unknown>,
): TransferBundleMetadata {
  if (record.kind !== "bundle") {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata v2 kind must be 'bundle'.",
    );
  }
  if (!Array.isArray(record.files)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle metadata files must be an array.",
    );
  }
  if (record.files.length < 1 || record.files.length > MAX_BUNDLE_FILES) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Bundle metadata must contain between 1 and ${MAX_BUNDLE_FILES} files.`,
    );
  }
  if (
    typeof record.originalSizeBytes !== "number" ||
    !Number.isSafeInteger(record.originalSizeBytes) ||
    record.originalSizeBytes < 0
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle originalSizeBytes must be a non-negative safe integer.",
    );
  }
  if (
    typeof record.chunkCount !== "number" ||
    !Number.isSafeInteger(record.chunkCount) ||
    record.chunkCount < 1
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle chunkCount must be a positive safe integer.",
    );
  }
  if (
    typeof record.chunkSizeBytes !== "number" ||
    !Number.isSafeInteger(record.chunkSizeBytes) ||
    record.chunkSizeBytes < 1
  ) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle chunkSizeBytes must be a positive safe integer.",
    );
  }

  const normalizedFiles: BundleFileEntry[] = [];
  let runningOffset = 0;

  for (const rawEntry of record.files) {
    if (
      typeof rawEntry !== "object" ||
      rawEntry === null ||
      Array.isArray(rawEntry)
    ) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Each bundle file entry must be an object.",
      );
    }
    const entry = rawEntry as Record<string, unknown>;
    const name = assertSafeValidatedFilename(entry.name);
    if (typeof entry.mimeType !== "string") {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Bundle file mimeType must be a string.",
      );
    }
    if (
      typeof entry.size !== "number" ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      typeof entry.byteOffset !== "number" ||
      !Number.isSafeInteger(entry.byteOffset) ||
      entry.byteOffset < 0 ||
      typeof entry.byteLength !== "number" ||
      !Number.isSafeInteger(entry.byteLength) ||
      entry.byteLength < 0
    ) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Bundle file sizes and offsets must be non-negative safe integers.",
      );
    }
    if (entry.byteLength !== entry.size) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Bundle file byteLength must equal size.",
      );
    }
    if (entry.byteOffset !== runningOffset) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Bundle file byte ranges must be strictly contiguous starting at 0.",
      );
    }

    normalizedFiles.push({
      name,
      mimeType: entry.mimeType,
      size: entry.size,
      byteOffset: entry.byteOffset,
      byteLength: entry.byteLength,
    });
    runningOffset += entry.byteLength;
  }

  if (runningOffset !== record.originalSizeBytes) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Bundle originalSizeBytes must equal sum of file byteLengths.",
    );
  }

  const normalized: TransferBundleMetadata = {
    version: 2,
    kind: "bundle",
    files: normalizedFiles,
    originalSizeBytes: record.originalSizeBytes,
    chunkCount: record.chunkCount,
    chunkSizeBytes: record.chunkSizeBytes,
  };

  if (record.intakeResponses !== undefined) {
    const validatedIntake = validateIntakeResponses(record.intakeResponses);
    if (validatedIntake.length > 0) {
      normalized.intakeResponses = validatedIntake;
    }
  }

  return normalized;
}

function validateTransferMetadata(value: unknown): TransferMetadata {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      "Transfer metadata must be a JSON object.",
    );
  }

  const record = value as Record<string, unknown>;
  if (record.version === 1) {
    return validateV1Metadata(record);
  }
  if (record.version === 2) {
    return validateV2BundleMetadata(record);
  }
  throw new GatewardCryptoError(
    "INVALID_METADATA",
    "Unsupported transfer metadata version.",
  );
}

/**
 * Builds a validated `v2` multi-file bundle manifest with contiguous byte offsets.
 */
export function buildBundleManifest(
  files: readonly { name: string; type?: string; size: number }[],
  chunkSizeBytes: number = CHUNK_SIZE_BYTES,
): TransferBundleMetadata {
  if (files.length < 1 || files.length > MAX_BUNDLE_FILES) {
    throw new GatewardCryptoError(
      "INVALID_METADATA",
      `Bundles must include between 1 and ${MAX_BUNDLE_FILES} files.`,
    );
  }

  const seenNames = new Set<string>();
  const entries: BundleFileEntry[] = [];
  let runningOffset = 0;

  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new GatewardCryptoError(
        "INVALID_METADATA",
        "Each bundle file size must be a non-negative safe integer.",
      );
    }

    let safeName = sanitizeBundleFilename(file.name);
    if (seenNames.has(safeName.toLowerCase())) {
      let counter = 2;
      const dotIdx = safeName.lastIndexOf(".");
      const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
      const ext = dotIdx > 0 ? safeName.slice(dotIdx) : "";
      while (seenNames.has(`${stem} (${counter})${ext}`.toLowerCase())) {
        counter += 1;
      }
      safeName = `${stem} (${counter})${ext}`.slice(0, MAX_BUNDLE_FILENAME_CHARS);
    }
    seenNames.add(safeName.toLowerCase());

    entries.push({
      name: safeName,
      mimeType: file.type?.trim() || "application/octet-stream",
      size: file.size,
      byteOffset: runningOffset,
      byteLength: file.size,
    });
    runningOffset += file.size;
  }

  const chunkCount =
    runningOffset === 0 ? 1 : Math.ceil(runningOffset / chunkSizeBytes);

  return {
    version: 2,
    kind: "bundle",
    files: entries,
    originalSizeBytes: runningOffset,
    chunkCount,
    chunkSizeBytes,
  };
}

/**
 * Normalizes `v1` single-file metadata and `v2` bundles into a uniform file entry list.
 */
export function normalizeTransferFiles(
  metadata: TransferMetadata,
  fallbackFilename: string = "gateward-decrypted-file",
): BundleFileEntry[] {
  if (metadata.version === 2) {
    return metadata.files;
  }
  if (metadata.kind === "file") {
    return [
      {
        name: sanitizeBundleFilename(metadata.filename || fallbackFilename),
        mimeType: metadata.mimeType || "application/octet-stream",
        size: metadata.originalSizeBytes,
        byteOffset: 0,
        byteLength: metadata.originalSizeBytes,
      },
    ];
  }
  return [];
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
