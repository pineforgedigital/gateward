import { GatewardCryptoError } from "./constants";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const BINARY_SLICE_SIZE = 0x8000;

/**
 * Encodes raw bytes as RFC 4648 Section 5 Base64URL without padding (`=`).
 */
export function encodeBase64Url(bytes: Uint8Array): string {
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
export function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
  if (
    typeof encoded !== "string" ||
    encoded.length === 0 ||
    !BASE64URL_PATTERN.test(encoded) ||
    encoded.length % 4 === 1
  ) {
    throw new GatewardCryptoError(
      "INVALID_ENCODING",
      "Input is not a valid unpadded Base64URL string.",
    );
  }

  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const paddingLength = (4 - (base64.length % 4)) % 4;
  const padded = base64 + "=".repeat(paddingLength);

  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new GatewardCryptoError(
      "INVALID_ENCODING",
      "Failed to decode Base64URL payload.",
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
