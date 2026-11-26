import { extractFileSlices } from "./chunks";
import { CHUNK_SIZE_BYTES, textEncoder, toBufferSource } from "./constants";
import type { BundleFileEntry } from "./metadata";

const ATTESTATION_DIRECT_HASH_MAX_BYTES = 50 * 1024 * 1024; // 50 MiB

function bufferToLowerHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < view.length; i++) {
    out += view[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Computes the lowercase SHA-256 hex digest of an in-memory byte buffer.
 */
export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    toBufferSource(copy),
  );
  return bufferToLowerHex(digest);
}

/**
 * Computes a deterministic SHA-256 hex digest over a `Blob`/`File`.
 * For payloads > 50 MiB, hashes 5 MiB slices sequentially (`gateward-chunked-sha256-v1`)
 * so OPFS-streamed multi-GiB files never blow browser RAM caps.
 */
export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  if (blob.size <= ATTESTATION_DIRECT_HASH_MAX_BYTES) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    return computeBytesSha256Hex(buf);
  }

  const sliceHashes: string[] = [];
  for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE_BYTES) {
    const end = Math.min(offset + CHUNK_SIZE_BYTES, blob.size);
    const sliceBytes = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    sliceHashes.push(await computeBytesSha256Hex(sliceBytes));
    sliceBytes.fill(0);
  }

  const manifest = `gateward-chunked-sha256-v1\n${blob.size}\n${sliceHashes.join("\n")}`;
  return computeBytesSha256Hex(textEncoder.encode(manifest));
}

/**
 * Computes a deterministic attestation SHA-256 digest over a decrypted transfer payload
 * (single secret text, single file, or ordered multi-file bundle) without loading
 * multi-file OPFS payloads into memory simultaneously.
 */
export async function computeBundleAttestationSha256Hex(params: {
  readonly files: readonly BundleFileEntry[];
  readonly chunks?: readonly Uint8Array<ArrayBuffer>[] | null;
  readonly opfsFile?: File | null;
}): Promise<string> {
  const { files, chunks = null, opfsFile = null } = params;
  if (files.length === 0) {
    throw new Error("Cannot compute attestation digest for an empty file set.");
  }

  const getFileBlob = (entry: BundleFileEntry): Blob => {
    if (opfsFile) {
      return opfsFile.slice(entry.byteOffset, entry.byteOffset + entry.size);
    }
    if (!chunks) {
      throw new Error("Decrypted chunks are unavailable in browser memory.");
    }
    const slices = extractFileSlices(chunks, entry.byteOffset, entry.size);
    return new Blob(slices, {
      type: entry.mimeType || "application/octet-stream",
    });
  };

  if (files.length === 1) {
    return computeBlobSha256Hex(getFileBlob(files[0]!));
  }

  const lines: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const entry = files[i]!;
    const digestHex = await computeBlobSha256Hex(getFileBlob(entry));
    lines.push(`${i}:${entry.size}:${digestHex}`);
  }

  const bundleCanonical = `gateward-bundle-sha256-v1\n${lines.join("\n")}`;
  return computeBytesSha256Hex(textEncoder.encode(bundleCanonical));
}
