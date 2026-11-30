export declare const CHUNK_SIZE_BYTES: number;
export declare const MTK_BYTES: number;
export declare const AES_GCM_IV_BYTES: number;
export declare const AES_GCM_TAG_BYTES: number;
export declare const AES_GCM_TAG_BITS: number;
export declare const AES_GCM_OVERHEAD_BYTES: number;
export declare const HKDF_INFO_METADATA: string;
export declare const HKDF_INFO_PAYLOAD: string;
export declare const MAX_CHUNK_INDEX: number;
export declare const MAX_BUNDLE_FILES: number;
export declare const MAX_BUNDLE_FILENAME_CHARS: number;

export interface ExtensionChunkByteSource {
  readonly size: number;
  slice(start: number, end: number): Promise<Uint8Array>;
}

export interface ExtensionTransferSubkeys {
  readonly metadataKey: CryptoKey;
  readonly payloadKey: CryptoKey;
}

export interface ExtensionMetadataV1 {
  version: 1;
  kind: "secret" | "file";
  filename?: string;
  mimeType: string;
  originalSizeBytes: number;
  chunkCount: number;
  chunkSizeBytes: number;
}

export interface ExtensionBundleFileEntry {
  name: string;
  mimeType: string;
  size: number;
  byteOffset: number;
  byteLength: number;
}

export interface ExtensionMetadataV2 {
  version: 2;
  kind: "bundle";
  files: ExtensionBundleFileEntry[];
  originalSizeBytes: number;
  chunkCount: number;
  chunkSizeBytes: number;
}

export type ExtensionTransferMetadata =
  | ExtensionMetadataV1
  | ExtensionMetadataV2;

export function encodeBase64Url(bytes: Uint8Array): string;
export function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer>;
export function generateMasterTransferKey(): Uint8Array<ArrayBuffer>;
export function encodeMasterTransferKey(mtk: Uint8Array): string;
export function decodeMasterTransferKey(
  encodedKey: string,
): Uint8Array<ArrayBuffer>;
export function deriveTransferKeys(
  mtk: Uint8Array,
  transferUuid: string,
): Promise<ExtensionTransferSubkeys>;
export function calculateChunkCount(
  totalSizeBytes: number,
  chunkSizeBytes?: number,
): number;
export function buildChunkAad(
  transferUuid: string,
  chunkIndex: number,
  isLastChunk: boolean,
): Uint8Array<ArrayBuffer>;
export function encryptChunk(params: {
  plaintext: Uint8Array;
  payloadKey: CryptoKey;
  transferUuid: string;
  chunkIndex: number;
  isLastChunk: boolean;
}): Promise<Uint8Array<ArrayBuffer>>;
export function sanitizeBundleFilename(rawName: string): string;
export function buildSecretMetadata(
  totalSizeBytes: number,
  chunkSizeBytes?: number,
): ExtensionMetadataV1;
export function buildSingleFileMetadata(
  file: { name: string; type?: string; size: number },
  chunkSizeBytes?: number,
): ExtensionMetadataV1;
export function buildBundleManifest(
  files: readonly { name: string; type?: string; size: number }[],
  chunkSizeBytes?: number,
): ExtensionMetadataV2;
export function encryptMetadata(
  metadata: ExtensionTransferMetadata,
  metadataKey: CryptoKey,
  transferUuid: string,
): Promise<Uint8Array<ArrayBuffer>>;
export function fromBytes(bytes: Uint8Array): ExtensionChunkByteSource;
export function fromBlob(blob: Blob): ExtensionChunkByteSource;
export function fromMultiSource(
  sources: readonly ExtensionChunkByteSource[],
): ExtensionChunkByteSource;
export function fromBlobs(
  blobs: readonly Blob[],
): ExtensionChunkByteSource;
export function zeroBytes(bytes: Uint8Array | null | undefined): void;
export function zeroBuffers(buffers: readonly Uint8Array[]): void;
