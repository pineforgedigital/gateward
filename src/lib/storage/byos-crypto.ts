import { randomBytes } from "node:crypto";
import { encodeBase64Url } from "@/lib/crypto";

const PLACEHOLDER_BYOS_KEY = "replace-with-32-byte-random-hex";
const BYOS_KEK_INFO = "gateward-v1-byos-cred-kek";
const BYOS_KEK_SALT = "gateward-byos-cred-salt-v1";
const BYOS_AAD_PREFIX = "gateward-v1-byos";
const AES_GCM_IV_BYTES = 12;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export type ByosCredentialField = "access_key_id" | "secret_access_key";

function isLocalAppEnvironment(
  env: Record<string, string | undefined>,
): boolean {
  if (env.NODE_ENV !== "production") {
    return true;
  }
  if (env.ALLOW_LOCAL_PROD_AUDIT?.trim().toLowerCase() !== "true") {
    return false;
  }
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) return false;
  try {
    const host = new URL(appUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

async function importByosAesKeyFromMaterial(
  secretMaterial: string,
): Promise<CryptoKey> {
  const hkdfBase = await globalThis.crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(secretMaterial),
    "HKDF",
    false,
    ["deriveKey"],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: utf8Encoder.encode(BYOS_KEK_SALT),
      info: utf8Encoder.encode(BYOS_KEK_INFO),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function deriveByosMasterAesKey(
  env: Record<string, string | undefined> = process.env,
): Promise<CryptoKey> {
  const configured = env.BYOS_CREDENTIAL_ENCRYPTION_KEY?.trim();
  let secretMaterial =
    configured && configured !== PLACEHOLDER_BYOS_KEY ? configured : null;

  if (!secretMaterial) {
    if (!isLocalAppEnvironment(env)) {
      throw new Error(
        "BYOS_CREDENTIAL_ENCRYPTION_KEY must be set in production.",
      );
    }
    secretMaterial =
      env.IP_HASH_PEPPER?.trim() || "gateward-local-dev-byos-enc-key";
  }

  return importByosAesKeyFromMaterial(secretMaterial);
}

async function derivePreviousByosMasterAesKey(
  env: Record<string, string | undefined> = process.env,
): Promise<CryptoKey | null> {
  const previous = env.BYOS_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS?.trim();
  if (
    !previous ||
    previous === PLACEHOLDER_BYOS_KEY ||
    previous === env.BYOS_CREDENTIAL_ENCRYPTION_KEY?.trim()
  ) {
    return null;
  }
  return importByosAesKeyFromMaterial(previous);
}

export function buildByosCredentialAad(
  organizationId: string,
  fieldName: ByosCredentialField,
): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(`${BYOS_AAD_PREFIX}:${organizationId}:${fieldName}`);
}

/**
 * Encrypts a BYOS S3/R2 credential (`access_key_id` or `secret_access_key`) at rest
 * with AES-256-GCM bound to `gateward-v1-byos:${organizationId}:${fieldName}` AAD.
 */
export async function encryptByosCredential(
  organizationId: string,
  fieldName: ByosCredentialField,
  plaintextSecret: string,
  env: Record<string, string | undefined> = process.env,
): Promise<Uint8Array<ArrayBuffer>> {
  const trimmed = plaintextSecret.trim();
  if (trimmed.length === 0) {
    throw new Error(`BYOS credential ${fieldName} cannot be empty.`);
  }
  const aesKey = await deriveByosMasterAesKey(env);
  const iv = new Uint8Array(randomBytes(AES_GCM_IV_BYTES));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: buildByosCredentialAad(organizationId, fieldName),
      tagLength: 128,
    },
    aesKey,
    utf8Encoder.encode(trimmed),
  );
  const ct = new Uint8Array(encrypted);
  const out = new Uint8Array(iv.byteLength + ct.byteLength);
  out.set(iv, 0);
  out.set(ct, iv.byteLength);
  return out;
}

/**
 * Decrypts and authenticates an encrypted BYOS S3/R2 credential bound to `(organizationId, fieldName)`.
 * Falls back to `BYOS_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` (decrypt-only) during key rotation.
 */
export async function decryptByosCredential(
  organizationId: string,
  fieldName: ByosCredentialField,
  ciphertext: Uint8Array,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  if (ciphertext.byteLength < AES_GCM_IV_BYTES + 16) {
    throw new Error(`Encrypted BYOS credential ${fieldName} is malformed.`);
  }
  const aesKey = await deriveByosMasterAesKey(env);
  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  iv.set(ciphertext.subarray(0, AES_GCM_IV_BYTES));
  const ct = new Uint8Array(ciphertext.byteLength - AES_GCM_IV_BYTES);
  ct.set(ciphertext.subarray(AES_GCM_IV_BYTES));
  const aad = buildByosCredentialAad(organizationId, fieldName);

  try {
    const plaintext = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: aad,
        tagLength: 128,
      },
      aesKey,
      ct,
    );
    return utf8Decoder.decode(new Uint8Array(plaintext));
  } catch (primaryErr) {
    const previousKey = await derivePreviousByosMasterAesKey(env);
    if (!previousKey) {
      throw primaryErr;
    }
    const plaintext = await globalThis.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: aad,
        tagLength: 128,
      },
      previousKey,
      ct,
    );
    return utf8Decoder.decode(new Uint8Array(plaintext));
  }
}

/**
 * Returns a redacted preview of an S3 access key ID (`****ABCD`), never exposing the full secret.
 */
export function maskAccessKeyId(accessKeyId: string): string {
  const trimmed = accessKeyId.trim();
  if (trimmed.length <= 4) {
    return "****";
  }
  return `****${trimmed.slice(-4)}`;
}

export function generateByosTestMarker(): string {
  return encodeBase64Url(new Uint8Array(randomBytes(8)));
}
