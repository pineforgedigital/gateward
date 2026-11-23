import {
  generateIdentityKeyPair,
  importIdentityPrivateKey,
  X25519_PUBLIC_KEY_BYTES,
} from "./account";
import {
  AES_GCM_IV_BYTES,
  AES_GCM_TAG_BYTES,
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  MTK_BYTES,
  textEncoder,
  toBufferSource,
} from "./constants";

export const HKDF_INFO_MTK_WRAP = "gateward-v1-mtk-wrap";
export const WRAPPED_MTK_BYTES =
  AES_GCM_IV_BYTES + MTK_BYTES + AES_GCM_TAG_BYTES; // 60 bytes

export interface WrappedMtkResult {
  readonly ephemeralPublicKey: Uint8Array<ArrayBuffer>;
  readonly wrappedMtk: Uint8Array<ArrayBuffer>;
}

async function importX25519PublicKey(publicKeyBytes: Uint8Array): Promise<CryptoKey> {
  if (publicKeyBytes.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  try {
    return await globalThis.crypto.subtle.importKey(
      "raw",
      toBufferSource(publicKeyBytes),
      { name: "X25519" },
      false,
      [],
    );
  } catch {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Invalid X25519 public key.",
    );
  }
}

async function deriveMtkWrapKey(
  sharedSecret: Uint8Array<ArrayBuffer>,
  transferUuid: string,
): Promise<CryptoKey> {
  const hkdfBaseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    sharedSecret,
    "HKDF",
    false,
    ["deriveKey"],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(transferUuid),
      info: textEncoder.encode(HKDF_INFO_MTK_WRAP),
    },
    hkdfBaseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Generates an ephemeral X25519 keypair, derives an AES-256-GCM wrapping key via
 * `X25519(ephPriv, recipientPubKey)` + `HKDF-SHA-256`, and wraps the 32-byte `MTK`
 * bound to `transferUuid` AAD.
 */
export async function wrapMtkForRecipient(
  mtk: Uint8Array,
  recipientPublicKey: Uint8Array,
  transferUuid: string,
): Promise<WrappedMtkResult> {
  if (mtk.byteLength !== MTK_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Master Transfer Key must be ${MTK_BYTES} bytes.`,
    );
  }
  assertTransferUuid(transferUuid);

  const [ephemeral, recipientKey] = await Promise.all([
    generateIdentityKeyPair(),
    importX25519PublicKey(recipientPublicKey),
  ]);

  let sharedSecret: Uint8Array<ArrayBuffer> | null = null;
  try {
    const ephPrivateKey = await importIdentityPrivateKey(
      ephemeral.privateKeyPkcs8,
      false,
    );
    const sharedBits = await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: recipientKey },
      ephPrivateKey,
      256,
    );
    sharedSecret = new Uint8Array(sharedBits);

    const wrapKey = await deriveMtkWrapKey(sharedSecret, transferUuid);
    const wrappedMtk = await encryptAesGcm(
      wrapKey,
      mtk,
      textEncoder.encode(transferUuid),
    );

    return {
      ephemeralPublicKey: ephemeral.publicKey,
      wrappedMtk,
    };
  } finally {
    ephemeral.privateKeyPkcs8.fill(0);
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
  }
}

/**
 * Recomputes `X25519(recipientPrivateKey, ephemeralPublicKey)` + `HKDF-SHA-256`
 * and unwraps the 32-byte `MTK` bound to `transferUuid`.
 */
export async function unwrapMtkForRecipient(
  wrappedMtk: Uint8Array,
  ephemeralPublicKey: Uint8Array,
  recipientPrivateKeyPkcs8: Uint8Array,
  transferUuid: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(transferUuid);

  const [ephPubKey, recipientPrivKey] = await Promise.all([
    importX25519PublicKey(ephemeralPublicKey),
    importIdentityPrivateKey(recipientPrivateKeyPkcs8, false),
  ]);

  let sharedSecret: Uint8Array<ArrayBuffer> | null = null;
  try {
    const sharedBits = await globalThis.crypto.subtle.deriveBits(
      { name: "X25519", public: ephPubKey },
      recipientPrivKey,
      256,
    );
    sharedSecret = new Uint8Array(sharedBits);

    const wrapKey = await deriveMtkWrapKey(sharedSecret, transferUuid);
    const mtk = await decryptAesGcm(
      wrapKey,
      wrappedMtk,
      textEncoder.encode(transferUuid),
      "INVALID_KEY",
      "Wrapped MTK",
    );

    if (mtk.byteLength !== MTK_BYTES) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        `Unwrapped MTK has unexpected length (${mtk.byteLength}).`,
      );
    }
    return mtk;
  } finally {
    if (sharedSecret) {
      sharedSecret.fill(0);
    }
  }
}
