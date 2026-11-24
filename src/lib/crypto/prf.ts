import {
  ACCOUNT_KEK_BYTES,
  importIdentityPrivateKey,
} from "./account";
import {
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textEncoder,
  toBufferSource,
} from "./constants";

export const PRF_SALT_BYTES = 32;
export const PRF_OUTPUT_BYTES = 32;
export const PRF_VAULT_BUNDLE_VERSION = 1;
export const HKDF_INFO_PRF_VAULT = "gateward-v1-passkey-prf-vault";
export const PRF_VAULT_AAD_PREFIX = "gateward-v1-prf-vault";

/**
 * Generates a fresh 32-byte per-credential WebAuthn PRF salt.
 */
export function generatePrfSalt(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(PRF_SALT_BYTES));
}

/**
 * Builds AES-256-GCM AAD binding a PRF-wrapped vault blob strictly to `(userId, credentialId)`.
 */
export function buildPrfVaultAad(
  userId: string,
  credentialId: string,
): Uint8Array<ArrayBuffer> {
  const uid = userId.trim();
  const cid = credentialId.trim();
  if (uid.length === 0 || cid.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Both userId and credentialId are required for PRF vault AAD.",
    );
  }
  return textEncoder.encode(`${PRF_VAULT_AAD_PREFIX}:${uid}:${cid}`);
}

/**
 * Derives a non-extractable AES-256-GCM key from a WebAuthn PRF extension output
 * using HKDF-SHA-256 with `prfSalt` and domain-separated info string.
 */
export async function derivePrfVaultWrapKey(
  prfOutput: Uint8Array,
  prfSalt: Uint8Array,
): Promise<CryptoKey> {
  if (prfOutput.byteLength < PRF_OUTPUT_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `WebAuthn PRF output must be at least ${PRF_OUTPUT_BYTES} bytes.`,
    );
  }
  if (prfSalt.byteLength !== PRF_SALT_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `WebAuthn PRF salt must be exactly ${PRF_SALT_BYTES} bytes.`,
    );
  }

  const hkdfBase = await globalThis.crypto.subtle.importKey(
    "raw",
    toBufferSource(prfOutput),
    "HKDF",
    false,
    ["deriveKey"],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: toBufferSource(prfSalt),
      info: textEncoder.encode(HKDF_INFO_PRF_VAULT),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Packs `0x01 || rawKek (32B) || privateKeyPkcs8` and encrypts it under the WebAuthn PRF
 * wrapping key bound to `gateward-v1-prf-vault:${userId}:${credentialId}`.
 */
export async function wrapVaultBundleWithPrf(params: {
  rawKek: Uint8Array;
  privateKeyPkcs8: Uint8Array;
  prfOutput: Uint8Array;
  prfSalt: Uint8Array;
  userId: string;
  credentialId: string;
}): Promise<Uint8Array<ArrayBuffer>> {
  const { rawKek, privateKeyPkcs8, prfOutput, prfSalt, userId, credentialId } =
    params;

  if (rawKek.byteLength !== ACCOUNT_KEK_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Account KEK must be exactly ${ACCOUNT_KEK_BYTES} bytes.`,
    );
  }

  await importIdentityPrivateKey(privateKeyPkcs8, false);

  const aad = buildPrfVaultAad(userId, credentialId);
  const wrapKey = await derivePrfVaultWrapKey(prfOutput, prfSalt);

  const bundle = new Uint8Array(
    1 + ACCOUNT_KEK_BYTES + privateKeyPkcs8.byteLength,
  );
  bundle[0] = PRF_VAULT_BUNDLE_VERSION;
  bundle.set(rawKek, 1);
  bundle.set(privateKeyPkcs8, 1 + ACCOUNT_KEK_BYTES);

  try {
    return await encryptAesGcm(wrapKey, bundle, aad);
  } finally {
    bundle.fill(0);
  }
}

/**
 * Unwraps a PRF-protected vault bundle in browser RAM, returning both the non-extractable
 * `kek` (for existing KEK-encrypted dashboard labels) and the PKCS#8 X25519 private key.
 */
export async function unwrapVaultBundleWithPrf(params: {
  wrappedVaultKey: Uint8Array;
  prfOutput: Uint8Array;
  prfSalt: Uint8Array;
  userId: string;
  credentialId: string;
}): Promise<{ kek: CryptoKey; privateKeyPkcs8: Uint8Array<ArrayBuffer> }> {
  const { wrappedVaultKey, prfOutput, prfSalt, userId, credentialId } = params;
  const aad = buildPrfVaultAad(userId, credentialId);
  const wrapKey = await derivePrfVaultWrapKey(prfOutput, prfSalt);

  const plaintext = await decryptAesGcm(
    wrapKey,
    wrappedVaultKey,
    aad,
    "INVALID_KEY",
    "PRF-wrapped vault bundle",
  );

  const rawKek = new Uint8Array(ACCOUNT_KEK_BYTES);
  try {
    if (
      plaintext.byteLength < 1 + ACCOUNT_KEK_BYTES + 16 ||
      plaintext[0] !== PRF_VAULT_BUNDLE_VERSION
    ) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "Unwrapped PRF vault bundle has invalid version or length.",
      );
    }

    rawKek.set(plaintext.subarray(1, 1 + ACCOUNT_KEK_BYTES));
    const privateKeyPkcs8 = new Uint8Array(
      plaintext.subarray(1 + ACCOUNT_KEK_BYTES),
    );

    const [kek] = await Promise.all([
      globalThis.crypto.subtle.importKey(
        "raw",
        rawKek,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      ),
      importIdentityPrivateKey(privateKeyPkcs8, false),
    ]);

    return { kek, privateKeyPkcs8 };
  } finally {
    plaintext.fill(0);
    rawKek.fill(0);
  }
}
