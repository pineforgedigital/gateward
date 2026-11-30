/**
 * Gateward Browser Extension — Zero-Knowledge Wire Protocol (v1 / v2)
 * Implements docs/PROTOCOL.md exclusively via the native Web Crypto API.
 */

export const CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB (5,242,880 bytes)
export const MTK_BYTES = 32; // 256-bit Master Transfer Key
export const AES_GCM_IV_BYTES = 12; // 96-bit IV
export const AES_GCM_TAG_BYTES = 16; // 128-bit GCM auth tag
export const AES_GCM_TAG_BITS = 128;
export const AES_GCM_OVERHEAD_BYTES = AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES;

export const HKDF_INFO_METADATA = "gateward-v1-metadata";
export const HKDF_INFO_PAYLOAD = "gateward-v1-payload";

export const MAX_CHUNK_INDEX = 0xffff_ffff;
export const MAX_BUNDLE_FILES = 50;
export const MAX_BUNDLE_FILENAME_CHARS = 255;

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const BINARY_SLICE_SIZE = 0x8000;

const textEncoder = new TextEncoder();

function toBufferSource(bytes) {
  if (bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function assertTransferUuid(transferUuid) {
  if (typeof transferUuid !== "string" || transferUuid.trim().length === 0) {
    throw new Error("transferUuid must be a non-empty string.");
  }
}

function assertMasterTransferKey(mtk) {
  if (!(mtk instanceof Uint8Array) || mtk.byteLength !== MTK_BYTES) {
    throw new Error(`Master Transfer Key must be exactly ${MTK_BYTES} bytes.`);
  }
}

function assertValidChunkSize(chunkSizeBytes) {
  if (!Number.isSafeInteger(chunkSizeBytes) || chunkSizeBytes < 1) {
    throw new Error("chunkSizeBytes must be a positive safe integer.");
  }
}

function assertValidChunkIndex(chunkIndex) {
  if (
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex > MAX_CHUNK_INDEX
  ) {
    throw new Error(`chunkIndex must be between 0 and ${MAX_CHUNK_INDEX}.`);
  }
}

/**
 * Encodes bytes as unpadded RFC 4648 Section 5 Base64URL.
 */
export function encodeBase64Url(bytes) {
  if (bytes.byteLength === 0) {
    return "";
  }
  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += BINARY_SLICE_SIZE) {
    const slice = bytes.subarray(offset, offset + BINARY_SLICE_SIZE);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Strictly decodes an unpadded Base64URL string into bytes.
 */
export function decodeBase64Url(encoded) {
  if (
    typeof encoded !== "string" ||
    encoded.length === 0 ||
    !BASE64URL_PATTERN.test(encoded) ||
    encoded.length % 4 === 1
  ) {
    throw new Error("Input is not a valid unpadded Base64URL string.");
  }

  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const paddingLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + "=".repeat(paddingLength);

  let binary;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("Failed to decode Base64URL payload.");
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generates a fresh 256-bit cryptographically random Master Transfer Key (MTK).
 */
export function generateMasterTransferKey() {
  return globalThis.crypto.getRandomValues(new Uint8Array(MTK_BYTES));
}

/**
 * Encodes a 256-bit MTK as an unpadded Base64URL string for URL #fragment transport.
 */
export function encodeMasterTransferKey(mtk) {
  assertMasterTransferKey(mtk);
  return encodeBase64Url(mtk);
}

/**
 * Decodes and validates an unpadded Base64URL-encoded 256-bit MTK.
 */
export function decodeMasterTransferKey(encodedKey) {
  const bytes = decodeBase64Url(encodedKey);
  assertMasterTransferKey(bytes);
  return bytes;
}

/**
 * Derives isolated, non-extractable AES-256-GCM subkeys (`metadataKey` and `payloadKey`)
 * from a 256-bit MTK using HKDF-SHA-256 with `transferUuid` as salt.
 */
export async function deriveTransferKeys(mtk, transferUuid) {
  assertMasterTransferKey(mtk);
  assertTransferUuid(transferUuid);

  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(mtk),
    "HKDF",
    false,
    ["deriveKey"],
  );

  const salt = textEncoder.encode(transferUuid);
  const derivedKeyType = { name: "AES-GCM", length: 256 };

  const [metadataKey, payloadKey] = await Promise.all([
    globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: textEncoder.encode(HKDF_INFO_METADATA),
      },
      baseKey,
      derivedKeyType,
      false,
      ["encrypt"],
    ),
    globalThis.crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: textEncoder.encode(HKDF_INFO_PAYLOAD),
      },
      baseKey,
      derivedKeyType,
      false,
      ["encrypt"],
    ),
  ]);

  return { metadataKey, payloadKey };
}

/**
 * Computes the chunk count for a payload of `totalSizeBytes`.
 * Always returns at least 1 so 0-byte payloads emit 1 authenticated chunk.
 */
export function calculateChunkCount(
  totalSizeBytes,
  chunkSizeBytes = CHUNK_SIZE_BYTES,
) {
  if (!Number.isSafeInteger(totalSizeBytes) || totalSizeBytes < 0) {
    throw new Error("totalSizeBytes must be a non-negative safe integer.");
  }
  assertValidChunkSize(chunkSizeBytes);

  if (totalSizeBytes === 0) {
    return 1;
  }
  return Math.ceil(totalSizeBytes / chunkSizeBytes);
}

/**
 * Builds chunk AAD: UTF8(transferUuid) || uint32_be(chunkIndex) || uint8(isLastChunk ? 1 : 0).
 */
export function buildChunkAad(transferUuid, chunkIndex, isLastChunk) {
  assertTransferUuid(transferUuid);
  assertValidChunkIndex(chunkIndex);

  const uuidBytes = textEncoder.encode(transferUuid);
  const aad = new Uint8Array(uuidBytes.byteLength + 5);
  aad.set(uuidBytes, 0);

  const view = new DataView(aad.buffer, aad.byteOffset, aad.byteLength);
  view.setUint32(uuidBytes.byteLength, chunkIndex, false);
  view.setUint8(uuidBytes.byteLength + 4, isLastChunk ? 1 : 0);

  return aad;
}

async function encryptAesGcm(key, plaintext, additionalData) {
  const iv = globalThis.crypto.getRandomValues(
    new Uint8Array(AES_GCM_IV_BYTES),
  );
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
 * Encrypts a single plaintext chunk with AES-256-GCM and chunk AAD.
 * Wire format: `[12B IV][ciphertext][16B GCM tag]`.
 */
export async function encryptChunk({
  plaintext,
  payloadKey,
  transferUuid,
  chunkIndex,
  isLastChunk,
}) {
  const aad = buildChunkAad(transferUuid, chunkIndex, isLastChunk);
  return encryptAesGcm(payloadKey, plaintext, aad);
}

/**
 * Strips path prefixes, NUL/control bytes, and traversal segments from a filename.
 */
export function sanitizeBundleFilename(rawName) {
  const withoutControls = String(rawName ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  const segments = withoutControls
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..");
  const basename = segments[segments.length - 1] ?? "unnamed-file";
  return basename.slice(0, MAX_BUNDLE_FILENAME_CHARS);
}

/**
 * Builds v1 secret text metadata matching docs/PROTOCOL.md.
 */
export function buildSecretMetadata(
  totalSizeBytes,
  chunkSizeBytes = CHUNK_SIZE_BYTES,
) {
  const chunkCount = calculateChunkCount(totalSizeBytes, chunkSizeBytes);
  return {
    version: 1,
    kind: "secret",
    mimeType: "text/plain; charset=utf-8",
    originalSizeBytes: totalSizeBytes,
    chunkCount,
    chunkSizeBytes,
  };
}

/**
 * Builds v1 single-file metadata matching docs/PROTOCOL.md.
 */
export function buildSingleFileMetadata(
  file,
  chunkSizeBytes = CHUNK_SIZE_BYTES,
) {
  const chunkCount = calculateChunkCount(file.size, chunkSizeBytes);
  return {
    version: 1,
    kind: "file",
    filename: sanitizeBundleFilename(file.name),
    mimeType: file.type?.trim() || "application/octet-stream",
    originalSizeBytes: file.size,
    chunkCount,
    chunkSizeBytes,
  };
}

/**
 * Builds a validated v2 multi-file bundle manifest with contiguous byte offsets.
 */
export function buildBundleManifest(
  files,
  chunkSizeBytes = CHUNK_SIZE_BYTES,
) {
  assertValidChunkSize(chunkSizeBytes);
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_BUNDLE_FILES) {
    throw new Error(
      `Bundles must include between 1 and ${MAX_BUNDLE_FILES} files.`,
    );
  }

  const seenNames = new Set();
  const entries = [];
  let runningOffset = 0;

  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error("Each bundle file size must be a non-negative safe integer.");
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

  const chunkCount = calculateChunkCount(runningOffset, chunkSizeBytes);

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
 * Encrypts transfer metadata JSON with `metadataKey` using AES-256-GCM and `transferUuid` as AAD.
 */
export async function encryptMetadata(metadata, metadataKey, transferUuid) {
  assertTransferUuid(transferUuid);
  const plaintext = textEncoder.encode(JSON.stringify(metadata));
  const aad = textEncoder.encode(transferUuid);
  try {
    return await encryptAesGcm(metadataKey, plaintext, aad);
  } finally {
    plaintext.fill(0);
  }
}

/**
 * Wraps an in-memory Uint8Array as a sliceable chunk byte source.
 */
export function fromBytes(bytes) {
  return {
    size: bytes.byteLength,
    async slice(start, end) {
      return bytes.subarray(start, end);
    },
  };
}

/**
 * Wraps a browser File or Blob as a lazy sliceable chunk byte source.
 */
export function fromBlob(blob) {
  return {
    size: blob.size,
    async slice(start, end) {
      const buffer = await blob.slice(start, end).arrayBuffer();
      return new Uint8Array(buffer);
    },
  };
}

/**
 * Virtually concatenates multiple lazy chunk byte sources without copying all files into RAM.
 */
export function fromMultiSource(sources) {
  const spans = [];
  let totalSize = 0;

  for (const source of sources) {
    const start = totalSize;
    const end = start + source.size;
    spans.push({ source, start, end });
    totalSize = end;
  }

  return {
    size: totalSize,
    async slice(start, end) {
      if (start < 0 || end < start || end > totalSize) {
        throw new Error(
          `Slice bounds [${start}, ${end}) exceed bundle size (${totalSize}).`,
        );
      }
      const targetLength = end - start;
      if (targetLength === 0) {
        return new Uint8Array(0);
      }

      const out = new Uint8Array(targetLength);
      let outOffset = 0;

      for (const span of spans) {
        if (span.end <= start) continue;
        if (span.start >= end) break;

        const localStart = Math.max(0, start - span.start);
        const localEnd = Math.min(span.source.size, end - span.start);
        if (localEnd > localStart) {
          const slicePart = await span.source.slice(localStart, localEnd);
          try {
            out.set(slicePart, outOffset);
            outOffset += slicePart.byteLength;
          } finally {
            slicePart.fill(0);
          }
        }
      }

      return out;
    },
  };
}

/**
 * Wraps multiple File or Blob objects as a single lazy chunk byte source.
 */
export function fromBlobs(blobs) {
  return fromMultiSource(blobs.map(fromBlob));
}

/**
 * Explicitly zeros sensitive byte buffers in RAM.
 */
export function zeroBytes(bytes) {
  if (bytes instanceof Uint8Array) {
    bytes.fill(0);
  }
}

/**
 * Explicitly zeros an array of byte buffers in RAM.
 */
export function zeroBuffers(buffers) {
  for (const buf of buffers) {
    zeroBytes(buf);
  }
}
