import { randomBytes } from "node:crypto";
import { encodeBase64Url } from "@/lib/crypto";

const PLACEHOLDER_WEBHOOK_KEY = "replace-with-32-byte-random-hex";
const WEBHOOK_SECRET_KEK_INFO = "gateward-v1-webhook-secret-kek";
const WEBHOOK_SECRET_KEK_SALT = "gateward-webhook-secret-salt-v1";
const WEBHOOK_SECRET_AAD_PREFIX = "gateward-v1-webhook-secret";
const AES_GCM_IV_BYTES = 12;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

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

async function importWebhookAesKeyFromMaterial(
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
      salt: utf8Encoder.encode(WEBHOOK_SECRET_KEK_SALT),
      info: utf8Encoder.encode(WEBHOOK_SECRET_KEK_INFO),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function deriveWebhookMasterAesKey(
  env: Record<string, string | undefined> = process.env,
): Promise<CryptoKey> {
  const configured = env.WEBHOOK_SECRET_ENCRYPTION_KEY?.trim();
  let secretMaterial =
    configured && configured !== PLACEHOLDER_WEBHOOK_KEY ? configured : null;

  if (!secretMaterial) {
    if (!isLocalAppEnvironment(env)) {
      throw new Error(
        "WEBHOOK_SECRET_ENCRYPTION_KEY must be set in production.",
      );
    }
    secretMaterial =
      env.IP_HASH_PEPPER?.trim() || "gateward-local-dev-webhook-enc-key";
  }

  return importWebhookAesKeyFromMaterial(secretMaterial);
}

async function derivePreviousWebhookMasterAesKey(
  env: Record<string, string | undefined> = process.env,
): Promise<CryptoKey | null> {
  const previous = env.WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS?.trim();
  if (
    !previous ||
    previous === PLACEHOLDER_WEBHOOK_KEY ||
    previous === env.WEBHOOK_SECRET_ENCRYPTION_KEY?.trim()
  ) {
    return null;
  }
  return importWebhookAesKeyFromMaterial(previous);
}

function buildWebhookSecretAad(webhookId: string): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(`${WEBHOOK_SECRET_AAD_PREFIX}:${webhookId}`);
}

/**
 * Generates a fresh 256-bit webhook HMAC signing secret (`whsec_<base64url>`).
 */
export function generateWebhookSigningSecret(): string {
  return `whsec_${encodeBase64Url(randomBytes(32))}`;
}

/**
 * Encrypts a webhook signing secret with AES-256-GCM bound to `webhookId` AAD.
 * Returns `[12B IV][ciphertext][16B GCM tag]`.
 */
export async function encryptWebhookSecret(
  webhookId: string,
  signingSecret: string,
  env: Record<string, string | undefined> = process.env,
): Promise<Uint8Array<ArrayBuffer>> {
  const aesKey = await deriveWebhookMasterAesKey(env);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: buildWebhookSecretAad(webhookId),
      tagLength: 128,
    },
    aesKey,
    utf8Encoder.encode(signingSecret),
  );
  const ct = new Uint8Array(encrypted);
  const out = new Uint8Array(iv.byteLength + ct.byteLength);
  out.set(iv, 0);
  out.set(ct, iv.byteLength);
  return out;
}

/**
 * Decrypts and authenticates an encrypted webhook signing secret bound to `webhookId`.
 * Falls back to `WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS` (decrypt-only) during key rotation.
 */
export async function decryptWebhookSecret(
  webhookId: string,
  secretCiphertext: Uint8Array,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  if (secretCiphertext.byteLength < AES_GCM_IV_BYTES + 16) {
    throw new Error("Encrypted webhook secret is malformed.");
  }
  const aesKey = await deriveWebhookMasterAesKey(env);
  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  iv.set(secretCiphertext.subarray(0, AES_GCM_IV_BYTES));
  const ct = new Uint8Array(secretCiphertext.byteLength - AES_GCM_IV_BYTES);
  ct.set(secretCiphertext.subarray(AES_GCM_IV_BYTES));
  const aad = buildWebhookSecretAad(webhookId);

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
    const previousKey = await derivePreviousWebhookMasterAesKey(env);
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
