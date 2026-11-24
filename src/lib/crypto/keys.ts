import {
  assertTransferUuid,
  GatewardCryptoError,
  HKDF_INFO_METADATA,
  HKDF_INFO_PAYLOAD,
  MTK_BYTES,
  textEncoder,
  toBufferSource,
} from "./constants";
import { decodeBase64Url, encodeBase64Url } from "./encoding";
import { PIN_KEY_BYTES } from "./pin";

export const SERVER_KEY_SHARE_BYTES = MTK_BYTES;

export interface TransferSubkeys {
  readonly metadataKey: CryptoKey;
  readonly payloadKey: CryptoKey;
}

function assertMasterTransferKey(mtk: Uint8Array): void {
  if (mtk.byteLength !== MTK_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Master Transfer Key must be exactly ${MTK_BYTES} bytes (received ${mtk.byteLength}).`,
    );
  }
}

/**
 * Generates a fresh 256-bit cryptographically random Master Transfer Key (`MTK`).
 */
export function generateMasterTransferKey(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(MTK_BYTES));
}

/**
 * Generates a fresh 256-bit server key share (`KeyB`) for Split-Key email delivery.
 */
export function generateServerKeyShare(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(
    new Uint8Array(SERVER_KEY_SHARE_BYTES),
  );
}

/**
 * Encodes a 256-bit `MTK` as an unpadded Base64URL string for URL `#fragment` transport.
 */
export function encodeMasterTransferKey(mtk: Uint8Array): string {
  assertMasterTransferKey(mtk);
  return encodeBase64Url(mtk);
}

/**
 * Decodes and validates a Base64URL-encoded 256-bit `MTK` from a URL `#fragment`.
 */
export function decodeMasterTransferKey(
  encodedKey: string,
): Uint8Array<ArrayBuffer> {
  const bytes = decodeBase64Url(encodedKey);
  assertMasterTransferKey(bytes);
  return bytes;
}

/**
 * Derives isolated, non-extractable AES-256-GCM subkeys (`metadataKey` and `payloadKey`)
 * from a 256-bit `MTK` (or `KeyA`), optionally mixed with a 256-bit `serverKeyShare` (`KeyB`)
 * and/or a 256-bit `pinKey`, using HKDF-SHA-256 with `transferUuid` as salt.
 */
export async function deriveTransferKeys(
  mtk: Uint8Array,
  transferUuid: string,
  pinKey?: Uint8Array,
  serverKeyShare?: Uint8Array,
): Promise<TransferSubkeys> {
  assertMasterTransferKey(mtk);
  assertTransferUuid(transferUuid);

  if (serverKeyShare !== undefined) {
    if (serverKeyShare.byteLength !== SERVER_KEY_SHARE_BYTES) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Server key share must be exactly ${SERVER_KEY_SHARE_BYTES} bytes (received ${serverKeyShare.byteLength}).`,
      );
    }
  }

  if (pinKey !== undefined) {
    if (pinKey.byteLength !== PIN_KEY_BYTES) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `PIN key must be exactly ${PIN_KEY_BYTES} bytes (received ${pinKey.byteLength}).`,
      );
    }
  }

  let baseKey: CryptoKey;
  if (serverKeyShare !== undefined || pinKey !== undefined) {
    const totalLength =
      MTK_BYTES +
      (serverKeyShare !== undefined ? SERVER_KEY_SHARE_BYTES : 0) +
      (pinKey !== undefined ? PIN_KEY_BYTES : 0);
    const mixedIkm = new Uint8Array(totalLength);
    let offset = 0;
    mixedIkm.set(mtk, offset);
    offset += MTK_BYTES;
    if (serverKeyShare !== undefined) {
      mixedIkm.set(serverKeyShare, offset);
      offset += SERVER_KEY_SHARE_BYTES;
    }
    if (pinKey !== undefined) {
      mixedIkm.set(pinKey, offset);
    }

    try {
      baseKey = await globalThis.crypto.subtle.importKey(
        "raw",
        mixedIkm,
        "HKDF",
        false,
        ["deriveKey"],
      );
    } finally {
      mixedIkm.fill(0);
    }
  } else {
    baseKey = await globalThis.crypto.subtle.importKey(
      "raw",
      toBufferSource(mtk),
      "HKDF",
      false,
      ["deriveKey"],
    );
  }

  const salt = textEncoder.encode(transferUuid);
  const derivedKeyType: AesDerivedKeyParams = { name: "AES-GCM", length: 256 };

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
      ["encrypt", "decrypt"],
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
      ["encrypt", "decrypt"],
    ),
  ]);

  return { metadataKey, payloadKey };
}
