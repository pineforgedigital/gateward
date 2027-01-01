import {
  assertTransferUuid,
  decryptAesGcm,
  encryptAesGcm,
  GatewardCryptoError,
  textEncoder,
  toBufferSource,
} from "./constants";

export const ACCOUNT_KDF_ITERATIONS = 600_000;
export const ACCOUNT_KDF_SALT_BYTES = 16;
export const AUTH_VERIFIER_BYTES = 32;
export const ACCOUNT_KEK_BYTES = 32;
export const X25519_PUBLIC_KEY_BYTES = 32;
export const RECOVERY_KEY_BYTES = 32;

export const ACCOUNT_KEK_AAD = "gateward-v1-account-privkey-kek";
export const ACCOUNT_RECOVERY_AAD = "gateward-v1-account-privkey-recovery";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_KEY_BASE32_LENGTH = 52; // ceil(256 / 5) = 52 Base32 chars

export interface IdentityKeyPair {
  readonly publicKey: Uint8Array<ArrayBuffer>;
  readonly privateKeyPkcs8: Uint8Array<ArrayBuffer>;
}

export interface SplitPasswordKeys {
  readonly authVerifier: Uint8Array<ArrayBuffer>;
  readonly kek: CryptoKey;
}

export interface SplitPasswordRawKeys extends SplitPasswordKeys {
  readonly rawKek: Uint8Array<ArrayBuffer>;
}

export interface GeneratedRecoveryKey {
  readonly raw: Uint8Array<ArrayBuffer>;
  readonly formatted: string;
}

export interface RewrappedAccountKeys {
  readonly privateKeyPkcs8: Uint8Array<ArrayBuffer>;
  readonly kdfSalt: Uint8Array<ArrayBuffer>;
  readonly authVerifier: Uint8Array<ArrayBuffer>;
  readonly encryptedPrivateKey: Uint8Array<ArrayBuffer>;
}

function isCryptoKeyPair(value: unknown): value is CryptoKeyPair {
  return (
    typeof value === "object" &&
    value !== null &&
    "publicKey" in value &&
    "privateKey" in value
  );
}

/**
 * Encodes a 256-bit Recovery Key as grouped unpadded RFC 4648 Base32 (`GW-XXXX-...`).
 */
export function formatRecoveryKey(rawBytes: Uint8Array): string {
  if (rawBytes.byteLength !== RECOVERY_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Recovery key must be ${RECOVERY_KEY_BYTES} bytes.`,
    );
  }

  let bits = 0;
  let value = 0;
  let encoded = "";

  for (const byte of rawBytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      const index = (value >>> (bits - 5)) & 0x1f;
      encoded += BASE32_ALPHABET[index] ?? "";
      bits -= 5;
    }
  }

  if (bits > 0) {
    const index = (value << (5 - bits)) & 0x1f;
    encoded += BASE32_ALPHABET[index] ?? "";
  }

  const groups: string[] = [];
  for (let i = 0; i < encoded.length; i += 4) {
    groups.push(encoded.slice(i, i + 4));
  }
  return `GW-${groups.join("-")}`;
}

/**
 * Parses a human-readable Recovery Key (`GW-XXXX-...`) back into 32 raw bytes.
 */
export function parseRecoveryKey(formatted: string): Uint8Array<ArrayBuffer> {
  if (typeof formatted !== "string") {
    throw new GatewardCryptoError("INVALID_KEY", "Recovery key is required.");
  }

  const cleaned = formatted
    .trim()
    .toUpperCase()
    .replace(/^GW-/, "")
    .replace(/[\s-]+/g, "");

  if (
    cleaned.length !== RECOVERY_KEY_BASE32_LENGTH ||
    !/^[A-Z2-7]+$/.test(cleaned)
  ) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Recovery key format is invalid.",
    );
  }

  const output = new Uint8Array(RECOVERY_KEY_BYTES);
  let bits = 0;
  let value = 0;
  let outIndex = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    const alphabetIndex = BASE32_ALPHABET.indexOf(ch);
    if (alphabetIndex === -1) {
      throw new GatewardCryptoError(
        "INVALID_KEY",
        "Recovery key contains invalid characters.",
      );
    }

    value = (value << 5) | alphabetIndex;
    bits += 5;

    if (bits >= 8) {
      if (outIndex >= RECOVERY_KEY_BYTES) {
        throw new GatewardCryptoError(
          "INVALID_KEY",
          "Recovery key decoded length overflow.",
        );
      }
      output[outIndex] = (value >>> (bits - 8)) & 0xff;
      outIndex += 1;
      bits -= 8;
    }
  }

  const trailingMask = (1 << bits) - 1;
  if (outIndex !== RECOVERY_KEY_BYTES || (value & trailingMask) !== 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Recovery key failed canonical decoding.",
    );
  }

  return output;
}

/**
 * Generates a fresh 256-bit Recovery Key and its `GW-XXXX-...` representation.
 */
export function generateRecoveryKey(): GeneratedRecoveryKey {
  const raw = globalThis.crypto.getRandomValues(
    new Uint8Array(RECOVERY_KEY_BYTES),
  );
  return {
    raw,
    formatted: formatRecoveryKey(raw),
  };
}

/**
 * Generates an X25519 identity keypair via native Web Crypto API.
 */
export async function generateIdentityKeyPair(): Promise<IdentityKeyPair> {
  const generated = await globalThis.crypto.subtle.generateKey(
    { name: "X25519" },
    true,
    ["deriveBits", "deriveKey"],
  );

  if (!isCryptoKeyPair(generated)) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "X25519 key generation did not return a keypair.",
    );
  }

  const [rawPublic, pkcs8Private] = await Promise.all([
    globalThis.crypto.subtle.exportKey("raw", generated.publicKey),
    globalThis.crypto.subtle.exportKey("pkcs8", generated.privateKey),
  ]);

  const publicKey = new Uint8Array(rawPublic);
  if (publicKey.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Unexpected X25519 public key length (${publicKey.byteLength}).`,
    );
  }

  return {
    publicKey,
    privateKeyPkcs8: new Uint8Array(pkcs8Private),
  };
}

/**
 * Imports and validates a PKCS#8-encoded X25519 private key.
 */
export async function importIdentityPrivateKey(
  privateKeyPkcs8: Uint8Array,
  extractable = false,
): Promise<CryptoKey> {
  try {
    return await globalThis.crypto.subtle.importKey(
      "pkcs8",
      toBufferSource(privateKeyPkcs8),
      { name: "X25519" },
      extractable,
      ["deriveBits", "deriveKey"],
    );
  } catch {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Invalid X25519 PKCS#8 private key.",
    );
  }
}

/**
 * Computes a lowercase SHA-256 hex fingerprint of a 32-byte X25519 public key.
 */
export async function computePublicKeyFingerprint(
  publicKey: Uint8Array,
): Promise<string> {
  if (publicKey.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `X25519 public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    toBufferSource(publicKey),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generates a 16-byte random salt for client-side PBKDF2-HMAC-SHA-256.
 */
export function generateKdfSalt(): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(
    new Uint8Array(ACCOUNT_KDF_SALT_BYTES),
  );
}

/**
 * Derives 64 bytes via PBKDF2-HMAC-SHA-256 (600,000 iterations), returning
 * `authVerifier`, non-extractable `kek`, AND a zeroable `rawKek` copy for
 * one-time Passkey PRF vault enrollment. Caller MUST zero `rawKek` in `finally`.
 */
export async function deriveSplitPasswordRawKek(
  password: string,
  kdfSalt: Uint8Array,
  iterations: number = ACCOUNT_KDF_ITERATIONS,
): Promise<SplitPasswordRawKeys> {
  if (typeof password !== "string" || password.length === 0) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "Password must be a non-empty string.",
    );
  }
  if (kdfSalt.byteLength !== ACCOUNT_KDF_SALT_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `KDF salt must be exactly ${ACCOUNT_KDF_SALT_BYTES} bytes.`,
    );
  }
  if (!Number.isInteger(iterations) || iterations < 100_000) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      "PBKDF2 iteration count is below minimum safety threshold.",
    );
  }

  const passwordKey = await globalThis.crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: toBufferSource(kdfSalt),
      iterations,
    },
    passwordKey,
    512,
  );

  const derivedBytes = new Uint8Array(derivedBits);
  try {
    const authVerifier = new Uint8Array(
      derivedBytes.subarray(0, AUTH_VERIFIER_BYTES),
    );
    const rawKek = new Uint8Array(
      derivedBytes.subarray(
        AUTH_VERIFIER_BYTES,
        AUTH_VERIFIER_BYTES + ACCOUNT_KEK_BYTES,
      ),
    );
    const kek = await globalThis.crypto.subtle.importKey(
      "raw",
      rawKek,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    return { authVerifier, rawKek, kek };
  } finally {
    derivedBytes.fill(0);
  }
}

/**
 * Derives 64 bytes via PBKDF2-HMAC-SHA-256 (600,000 iterations):
 * - First 32 bytes: `authVerifier` (sent to server; server never sees raw password)
 * - Second 32 bytes: non-extractable AES-256-GCM `kek` (stays in browser)
 */
export async function deriveSplitPasswordKeys(
  password: string,
  kdfSalt: Uint8Array,
  iterations: number = ACCOUNT_KDF_ITERATIONS,
): Promise<SplitPasswordKeys> {
  const { authVerifier, rawKek, kek } = await deriveSplitPasswordRawKek(
    password,
    kdfSalt,
    iterations,
  );
  rawKek.fill(0);
  return { authVerifier, kek };
}

/**
 * Wraps the user's X25519 private key using the PBKDF2-derived `kek`.
 */
export async function wrapPrivateKeyWithKek(
  privateKeyPkcs8: Uint8Array,
  kek: CryptoKey,
): Promise<Uint8Array<ArrayBuffer>> {
  await importIdentityPrivateKey(privateKeyPkcs8, false);
  return encryptAesGcm(
    kek,
    privateKeyPkcs8,
    textEncoder.encode(ACCOUNT_KEK_AAD),
  );
}

/**
 * Unwraps the user's X25519 private key using the PBKDF2-derived `kek`.
 */
export async function unwrapPrivateKeyWithKek(
  wrappedBlob: Uint8Array,
  kek: CryptoKey,
): Promise<Uint8Array<ArrayBuffer>> {
  const plaintext = await decryptAesGcm(
    kek,
    wrappedBlob,
    textEncoder.encode(ACCOUNT_KEK_AAD),
    "INVALID_KEY",
    "Encrypted private key",
  );
  try {
    await importIdentityPrivateKey(plaintext, false);
    return plaintext;
  } catch (err) {
    plaintext.fill(0);
    throw err;
  }
}

async function importRecoveryAesKey(
  recoveryKey: string | Uint8Array,
): Promise<CryptoKey> {
  const raw =
    typeof recoveryKey === "string"
      ? parseRecoveryKey(recoveryKey)
      : toBufferSource(recoveryKey);

  if (raw.byteLength !== RECOVERY_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Recovery key must be ${RECOVERY_KEY_BYTES} bytes.`,
    );
  }

  try {
    return await globalThis.crypto.subtle.importKey(
      "raw",
      raw,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    if (typeof recoveryKey === "string") {
      raw.fill(0);
    }
  }
}

/**
 * Wraps the user's X25519 private key using their 256-bit Recovery Key.
 */
export async function wrapPrivateKeyWithRecoveryKey(
  privateKeyPkcs8: Uint8Array,
  recoveryKey: string | Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  await importIdentityPrivateKey(privateKeyPkcs8, false);
  const aesKey = await importRecoveryAesKey(recoveryKey);
  return encryptAesGcm(
    aesKey,
    privateKeyPkcs8,
    textEncoder.encode(ACCOUNT_RECOVERY_AAD),
  );
}

/**
 * Unwraps the user's X25519 private key using their 256-bit Recovery Key.
 */
export async function unwrapPrivateKeyWithRecoveryKey(
  wrappedBlob: Uint8Array,
  recoveryKey: string | Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const aesKey = await importRecoveryAesKey(recoveryKey);
  const plaintext = await decryptAesGcm(
    aesKey,
    wrappedBlob,
    textEncoder.encode(ACCOUNT_RECOVERY_AAD),
    "INVALID_KEY",
    "Recovery-wrapped private key",
  );
  try {
    await importIdentityPrivateKey(plaintext, false);
    return plaintext;
  } catch (err) {
    plaintext.fill(0);
    throw err;
  }
}

/**
 * Unwraps an account's X25519 private key with the Recovery Key and re-wraps it
 * under a newly derived PBKDF2 salt, `authVerifier`, and `kek`.
 */
export async function rewrapPrivateKeyWithNewPassword(
  recoveryEncryptedPrivateKey: Uint8Array,
  recoveryKeyFormatted: string,
  newPassword: string,
  iterations: number = ACCOUNT_KDF_ITERATIONS,
): Promise<RewrappedAccountKeys> {
  const privateKeyPkcs8 = await unwrapPrivateKeyWithRecoveryKey(
    recoveryEncryptedPrivateKey,
    recoveryKeyFormatted,
  );
  const kdfSalt = generateKdfSalt();
  const { authVerifier, kek } = await deriveSplitPasswordKeys(
    newPassword,
    kdfSalt,
    iterations,
  );
  const encryptedPrivateKey = await wrapPrivateKeyWithKek(privateKeyPkcs8, kek);

  return {
    privateKeyPkcs8,
    kdfSalt,
    authVerifier,
    encryptedPrivateKey,
  };
}

/**
 * Computes a zero-knowledge X25519 ECDH + HMAC-SHA-256 proof-of-possession
 * for account recovery without exposing the Recovery Key or private key.
 */
export async function computeRecoveryProof(
  privateKeyPkcs8: Uint8Array,
  serverEphemeralPublicKey: Uint8Array,
  challengeId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertTransferUuid(challengeId);
  if (serverEphemeralPublicKey.byteLength !== X25519_PUBLIC_KEY_BYTES) {
    throw new GatewardCryptoError(
      "INVALID_KEY",
      `Server ephemeral public key must be ${X25519_PUBLIC_KEY_BYTES} bytes.`,
    );
  }

  const [privateKey, serverPubKey] = await Promise.all([
    importIdentityPrivateKey(privateKeyPkcs8, false),
    globalThis.crypto.subtle.importKey(
      "raw",
      toBufferSource(serverEphemeralPublicKey),
      { name: "X25519" },
      false,
      [],
    ),
  ]);

  const sharedBits = await globalThis.crypto.subtle.deriveBits(
    { name: "X25519", public: serverPubKey },
    privateKey,
    256,
  );

  const sharedBytes = new Uint8Array(sharedBits);
  try {
    const hmacKey = await globalThis.crypto.subtle.importKey(
      "raw",
      sharedBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await globalThis.crypto.subtle.sign(
      "HMAC",
      hmacKey,
      textEncoder.encode(challengeId),
    );
    return new Uint8Array(signature);
  } finally {
    sharedBytes.fill(0);
  }
}
