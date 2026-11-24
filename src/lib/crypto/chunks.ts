import {
  assertTransferUuid,
  CHUNK_SIZE_BYTES,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  MAX_CHUNK_INDEX,
  textDecoder,
  textEncoder,
} from "./constants";

export interface ChunkByteSource {
  readonly size: number;
  slice(start: number, end: number): Promise<Uint8Array>;
}

export interface EncryptedChunk {
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly isLastChunk: boolean;
  readonly plaintextSize: number;
  readonly ciphertext: Uint8Array<ArrayBuffer>;
}

export interface DecryptedChunk {
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly isLastChunk: boolean;
  readonly plaintext: Uint8Array<ArrayBuffer>;
}

export interface ChunkEncryptParams {
  plaintext: Uint8Array;
  payloadKey: CryptoKey;
  transferUuid: string;
  chunkIndex: number;
  isLastChunk: boolean;
}

export interface ChunkDecryptParams {
  ciphertext: Uint8Array;
  payloadKey: CryptoKey;
  transferUuid: string;
  chunkIndex: number;
  isLastChunk: boolean;
}

export interface EncryptChunksOptions {
  payloadKey: CryptoKey;
  transferUuid: string;
  chunkSizeBytes?: number;
}

export interface DecryptChunksOptions {
  payloadKey: CryptoKey;
  transferUuid: string;
  expectedChunkCount: number;
}

function assertValidChunkSize(chunkSizeBytes: number): void {
  if (!Number.isSafeInteger(chunkSizeBytes) || chunkSizeBytes < 1) {
    throw new GatewardCryptoError(
      "INVALID_CHUNK",
      "chunkSizeBytes must be a positive safe integer.",
    );
  }
}

function assertValidChunkIndex(chunkIndex: number): void {
  if (
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex > MAX_CHUNK_INDEX
  ) {
    throw new GatewardCryptoError(
      "INVALID_CHUNK",
      `chunkIndex must be an integer between 0 and ${MAX_CHUNK_INDEX}.`,
    );
  }
}

/**
 * Computes the chunk count for a payload of `totalSizeBytes`.
 * Always returns at least `1` so 0-byte payloads still emit an authenticated final chunk.
 */
export function calculateChunkCount(
  totalSizeBytes: number,
  chunkSizeBytes: number = CHUNK_SIZE_BYTES,
): number {
  if (!Number.isSafeInteger(totalSizeBytes) || totalSizeBytes < 0) {
    throw new GatewardCryptoError(
      "INVALID_CHUNK",
      "totalSizeBytes must be a non-negative safe integer.",
    );
  }
  assertValidChunkSize(chunkSizeBytes);

  if (totalSizeBytes === 0) {
    return 1;
  }

  return Math.ceil(totalSizeBytes / chunkSizeBytes);
}

/**
 * Builds chunk Additional Authenticated Data (AAD):
 * `UTF8(transferUuid) || uint32_be(chunkIndex) || uint8(isLastChunk ? 1 : 0)`.
 */
export function buildChunkAad(
  transferUuid: string,
  chunkIndex: number,
  isLastChunk: boolean,
): Uint8Array<ArrayBuffer> {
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
}: ChunkEncryptParams): Promise<Uint8Array<ArrayBuffer>> {
  const aad = buildChunkAad(transferUuid, chunkIndex, isLastChunk);
  return encryptAesGcm(payloadKey, plaintext, aad);
}

/**
 * Decrypts and authenticates a single wire chunk `[12B IV][ciphertext][16B GCM tag]`.
 */
export async function decryptChunk({
  ciphertext,
  payloadKey,
  transferUuid,
  chunkIndex,
  isLastChunk,
}: ChunkDecryptParams): Promise<Uint8Array<ArrayBuffer>> {
  const aad = buildChunkAad(transferUuid, chunkIndex, isLastChunk);
  return decryptAesGcm(
    payloadKey,
    ciphertext,
    aad,
    "INVALID_CHUNK",
    `Encrypted chunk ${chunkIndex}`,
  );
}

/**
 * Wraps a browser `File` or `Blob` as a lazy sliceable `ChunkByteSource`
 * so multi-gigabyte files are read one 5 MiB chunk at a time.
 */
export function fromBlob(blob: Blob): ChunkByteSource {
  return {
    size: blob.size,
    async slice(start: number, end: number): Promise<Uint8Array> {
      const buffer = await blob.slice(start, end).arrayBuffer();
      return new Uint8Array(buffer);
    },
  };
}

/**
 * Wraps an in-memory `Uint8Array` as a `ChunkByteSource` using zero-copy subarrays.
 */
export function fromBytes(bytes: Uint8Array): ChunkByteSource {
  return {
    size: bytes.byteLength,
    async slice(start: number, end: number): Promise<Uint8Array> {
      return bytes.subarray(start, end);
    },
  };
}

/**
 * Virtually concatenates multiple lazy `ChunkByteSource` inputs without copying
 * all files into RAM at once, slicing lazily across file boundaries per 5 MiB chunk.
 */
export function fromMultiSource(
  sources: readonly ChunkByteSource[],
): ChunkByteSource {
  const spans: { source: ChunkByteSource; start: number; end: number }[] = [];
  let totalSize = 0;

  for (const source of sources) {
    const start = totalSize;
    const end = start + source.size;
    spans.push({ source, start, end });
    totalSize = end;
  }

  return {
    size: totalSize,
    async slice(start: number, end: number): Promise<Uint8Array> {
      if (start < 0 || end < start || end > totalSize) {
        throw new GatewardCryptoError(
          "INVALID_CHUNK",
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
          out.set(slicePart, outOffset);
          outOffset += slicePart.byteLength;
        }
      }

      return out;
    },
  };
}

/**
 * Wraps multiple `File` / `Blob` objects as a single lazy `ChunkByteSource`.
 */
export function fromBlobs(blobs: readonly Blob[]): ChunkByteSource {
  return fromMultiSource(blobs.map(fromBlob));
}

/**
 * Extracts zero-copy subarray slices covering `[byteOffset, byteOffset + byteLength)`
 * across decrypted chunks for selective in-RAM preview or single-file download.
 */
export function extractFileSlices(
  decryptedChunks: readonly Uint8Array<ArrayBuffer>[],
  byteOffset: number,
  byteLength: number,
): Uint8Array<ArrayBuffer>[] {
  if (
    !Number.isSafeInteger(byteOffset) ||
    byteOffset < 0 ||
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0
  ) {
    throw new GatewardCryptoError(
      "INVALID_CHUNK",
      "File extraction byteOffset and byteLength must be non-negative safe integers.",
    );
  }

  if (byteLength === 0) {
    return [];
  }

  const targetEnd = byteOffset + byteLength;
  const totalAvailable = decryptedChunks.reduce(
    (sum, chunk) => sum + chunk.byteLength,
    0,
  );
  if (targetEnd > totalAvailable) {
    throw new GatewardCryptoError(
      "TRUNCATED_STREAM",
      `Bundle byte range [${byteOffset}, ${targetEnd}) exceeds decrypted size (${totalAvailable}).`,
    );
  }

  const slices: Uint8Array<ArrayBuffer>[] = [];
  let cursor = 0;

  for (const chunk of decryptedChunks) {
    const chunkStart = cursor;
    const chunkEnd = cursor + chunk.byteLength;
    cursor = chunkEnd;

    if (chunkEnd <= byteOffset) continue;
    if (chunkStart >= targetEnd) break;

    const localStart = Math.max(0, byteOffset - chunkStart);
    const localEnd = Math.min(chunk.byteLength, targetEnd - chunkStart);
    if (localEnd > localStart) {
      slices.push(chunk.subarray(localStart, localEnd));
    }
  }

  return slices;
}

/**
 * Explicitly zeros an array of decrypted byte buffers in RAM.
 */
export function zeroByteBuffers(buffers: readonly Uint8Array[]): void {
  for (const buf of buffers) {
    buf.fill(0);
  }
}

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

function normalizeByteSource(
  input: ChunkByteSource | Blob | Uint8Array,
): ChunkByteSource {
  if (input instanceof Uint8Array) {
    return fromBytes(input);
  }
  if (isBlob(input)) {
    return fromBlob(input);
  }
  return input;
}

/**
 * Streams encrypted 5 MiB chunks sequentially from a `File`, `Blob`, `Uint8Array`, or `ChunkByteSource`.
 * Only one chunk is held in RAM at a time.
 */
export async function* encryptChunks(
  input: ChunkByteSource | Blob | Uint8Array,
  {
    payloadKey,
    transferUuid,
    chunkSizeBytes = CHUNK_SIZE_BYTES,
  }: EncryptChunksOptions,
): AsyncGenerator<EncryptedChunk> {
  assertTransferUuid(transferUuid);
  assertValidChunkSize(chunkSizeBytes);

  const source = normalizeByteSource(input);
  const totalChunks = calculateChunkCount(source.size, chunkSizeBytes);

  if (totalChunks - 1 > MAX_CHUNK_INDEX) {
    throw new GatewardCryptoError(
      "INVALID_CHUNK",
      "Payload exceeds maximum addressable chunk index.",
    );
  }

  if (source.size === 0) {
    const ciphertext = await encryptChunk({
      plaintext: new Uint8Array(0),
      payloadKey,
      transferUuid,
      chunkIndex: 0,
      isLastChunk: true,
    });
    yield {
      chunkIndex: 0,
      totalChunks: 1,
      isLastChunk: true,
      plaintextSize: 0,
      ciphertext,
    };
    return;
  }

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * chunkSizeBytes;
    const end = Math.min(start + chunkSizeBytes, source.size);
    const plaintextSlice = await source.slice(start, end);
    const isLastChunk = chunkIndex === totalChunks - 1;

    const ciphertext = await encryptChunk({
      plaintext: plaintextSlice,
      payloadKey,
      transferUuid,
      chunkIndex,
      isLastChunk,
    });

    yield {
      chunkIndex,
      totalChunks,
      isLastChunk,
      plaintextSize: plaintextSlice.byteLength,
      ciphertext,
    };
  }
}

/**
 * Sequentially decrypts and authenticates an ordered stream of encrypted chunks,
 * verifying chunk order (`chunkIndex`) and completeness (`isLastChunk` + `expectedChunkCount`).
 */
export async function* decryptChunks(
  encryptedChunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  { payloadKey, transferUuid, expectedChunkCount }: DecryptChunksOptions,
): AsyncGenerator<DecryptedChunk> {
  assertTransferUuid(transferUuid);

  if (
    !Number.isInteger(expectedChunkCount) ||
    expectedChunkCount < 1 ||
    expectedChunkCount - 1 > MAX_CHUNK_INDEX
  ) {
    throw new GatewardCryptoError(
      "INVALID_CHUNK",
      "expectedChunkCount must be a positive integer within uint32 chunk index bounds.",
    );
  }

  let chunkIndex = 0;
  for await (const encryptedChunk of encryptedChunks) {
    if (chunkIndex >= expectedChunkCount) {
      throw new GatewardCryptoError(
        "EXTRA_CHUNKS",
        `Received unexpected chunk ${chunkIndex} beyond expectedChunkCount (${expectedChunkCount}).`,
      );
    }

    const isLastChunk = chunkIndex === expectedChunkCount - 1;
    const plaintext = await decryptChunk({
      ciphertext: encryptedChunk,
      payloadKey,
      transferUuid,
      chunkIndex,
      isLastChunk,
    });

    yield {
      chunkIndex,
      totalChunks: expectedChunkCount,
      isLastChunk,
      plaintext,
    };

    chunkIndex += 1;
  }

  if (chunkIndex < expectedChunkCount) {
    throw new GatewardCryptoError(
      "TRUNCATED_STREAM",
      `Stream ended after ${chunkIndex} chunk(s); expected ${expectedChunkCount}.`,
    );
  }
}

/**
 * Collects yielded decrypted chunks into a single `Uint8Array` (intended for small secrets/tests).
 */
export async function collectDecryptedBytes(
  decryptedStream: AsyncIterable<DecryptedChunk>,
): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let totalBytes = 0;

  for await (const part of decryptedStream) {
    parts.push(part.plaintext);
    totalBytes += part.plaintext.byteLength;
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.byteLength;
  }
  return combined;
}

/**
 * Convenience helper to encrypt a UTF-8 text secret through the chunked AES-256-GCM pipeline.
 */
export async function encryptTextSecret(
  secret: string,
  options: EncryptChunksOptions,
): Promise<EncryptedChunk[]> {
  const bytes = textEncoder.encode(secret);
  const chunks: EncryptedChunk[] = [];
  for await (const chunk of encryptChunks(bytes, options)) {
    chunks.push(chunk);
  }
  return chunks;
}

/**
 * Convenience helper to decrypt a UTF-8 text secret from an ordered chunk stream.
 */
export async function decryptTextSecret(
  encryptedChunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  options: DecryptChunksOptions,
): Promise<string> {
  const bytes = await collectDecryptedBytes(
    decryptChunks(encryptedChunks, options),
  );
  return textDecoder.decode(bytes);
}
