import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { resolveIpHashPepper } from "@/lib/security/ip-hash";

export const TOTP_ISSUER = "Gateward";
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW_STEPS = 1;
export const TOTP_SECRET_BYTES = 20; // 160-bit RFC 4226 / RFC 6238 secret
export const TOTP_BACKUP_CODE_COUNT = 8;
export const MFA_CHALLENGE_TTL_MINUTES = 5;
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BACKUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 unambiguous chars (5 bits/char)
const PLACEHOLDER_KEY = "replace-with-32-byte-random-hex";
const TOTP_SECRET_KEK_INFO = "gateward-v1-totp-secret-kek";
const TOTP_SECRET_KEK_SALT = "gateward-totp-secret-salt-v1";
const TOTP_SECRET_AAD_PREFIX = "gateward-v1-totp-secret";
const AES_GCM_IV_BYTES = 12;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export const totpCodeSchema = z
  .string()
  .trim()
  .min(6, "Enter the 6-digit authenticator code.")
  .max(32, "Code is too long.");

export const mfaLoginVerifySchema = z.object({
  mfa_challenge_token: z
    .string()
    .trim()
    .min(16, "Invalid verification session.")
    .max(256, "Invalid verification session."),
  code: totpCodeSchema,
});

export const totpVerifyEnrollmentSchema = z.object({
  code: totpCodeSchema,
});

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

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Uint8Array {
  const cleaned = input.replace(/[\s=-]+/g, "").toUpperCase();
  if (cleaned.length === 0) {
    throw new Error("Base32 input is empty.");
  }
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]!);
    if (idx === -1) {
      throw new Error("Invalid Base32 character.");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/**
 * Generates a fresh 160-bit Base32-encoded TOTP secret.
 */
export function generateTotpSecret(): string {
  return encodeBase32(new Uint8Array(randomBytes(TOTP_SECRET_BYTES)));
}

/**
 * Builds a standard `otpauth://totp/...` URI for authenticator app QR enrollment.
 */
export function buildTotpOtpAuthUri(params: {
  accountName: string;
  secret: string;
  issuer?: string;
}): string {
  const issuer = params.issuer ?? TOTP_ISSUER;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(params.accountName)}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * Computes the 6-digit RFC 6238 TOTP code for a given Base32 secret and time step.
 */
export function computeTotpCode(secretBase32: string, step: number): string {
  const key = decodeBase32(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step), 0);

  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, "0");
}

export function normalizeTotpDigits(rawCode: string): string | null {
  const digits = rawCode.replace(/[\s-]+/g, "");
  if (!/^\d{6}$/.test(digits)) {
    return null;
  }
  return digits;
}

export type TotpVerifyResult =
  | { readonly valid: true; readonly matchedStep: number }
  | { readonly valid: false; readonly reason: "invalid" | "replayed" };

/**
 * Verifies a 6-digit RFC 6238 TOTP code within ±`windowSteps` and enforces
 * monotonic `lastUsedStep` replay protection.
 */
export function verifyTotpCode(params: {
  secretBase32: string;
  code: string;
  nowMs?: number;
  lastUsedStep?: number | null;
  windowSteps?: number;
}): TotpVerifyResult {
  const normalized = normalizeTotpDigits(params.code);
  if (!normalized) {
    return { valid: false, reason: "invalid" };
  }

  const nowMs = params.nowMs ?? Date.now();
  const windowSteps = params.windowSteps ?? TOTP_WINDOW_STEPS;
  const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  const providedBuf = Buffer.from(normalized, "utf8");

  let matchedStep: number | null = null;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidateStep = currentStep + delta;
    if (candidateStep < 0) continue;
    const expected = computeTotpCode(params.secretBase32, candidateStep);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (
      expectedBuf.byteLength === providedBuf.byteLength &&
      timingSafeEqual(expectedBuf, providedBuf)
    ) {
      matchedStep = candidateStep;
      break;
    }
  }

  if (matchedStep === null) {
    return { valid: false, reason: "invalid" };
  }

  if (
    params.lastUsedStep !== null &&
    params.lastUsedStep !== undefined &&
    matchedStep <= params.lastUsedStep
  ) {
    return { valid: false, reason: "replayed" };
  }

  return { valid: true, matchedStep };
}

/**
 * Generates `TOTP_BACKUP_CODE_COUNT` high-entropy single-use recovery backup codes
 * formatted as `XXXXX-XXXXX` (50 bits of entropy per code).
 */
export function generateTotpBackupCodes(
  count: number = TOTP_BACKUP_CODE_COUNT,
): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(10);
    let raw = "";
    for (let j = 0; j < 10; j++) {
      raw += BACKUP_CODE_ALPHABET[bytes[j]! & 31];
    }
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

export function normalizeTotpBackupCode(rawCode: string): string | null {
  const cleaned = rawCode.replace(/[\s-]+/g, "").toUpperCase();
  if (cleaned.length !== 10) {
    return null;
  }
  for (let i = 0; i < cleaned.length; i++) {
    if (!BACKUP_CODE_ALPHABET.includes(cleaned[i]!)) {
      return null;
    }
  }
  return cleaned;
}

export function hashTotpBackupCode(
  userId: string,
  normalizedCode: string,
): string {
  const pepper = resolveIpHashPepper();
  return createHmac("sha256", pepper)
    .update(`totp-backup:${userId}:${normalizedCode}`, "utf8")
    .digest("hex");
}

export function verifyTotpBackupCodeHash(
  storedHash: string,
  candidateHash: string,
): boolean {
  const a = Buffer.from(storedHash, "utf8");
  const b = Buffer.from(candidateHash, "utf8");
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  return timingSafeEqual(a, b);
}

async function importTotpAesKeyFromMaterial(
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
      salt: utf8Encoder.encode(TOTP_SECRET_KEK_SALT),
      info: utf8Encoder.encode(TOTP_SECRET_KEK_INFO),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function deriveTotpMasterAesKey(
  env: Record<string, string | undefined> = process.env,
): Promise<CryptoKey> {
  const configured =
    env.TOTP_SECRET_ENCRYPTION_KEY?.trim() ||
    env.WEBHOOK_SECRET_ENCRYPTION_KEY?.trim();
  let secretMaterial =
    configured && configured !== PLACEHOLDER_KEY ? configured : null;

  if (!secretMaterial) {
    if (!isLocalAppEnvironment(env)) {
      throw new Error(
        "TOTP_SECRET_ENCRYPTION_KEY or WEBHOOK_SECRET_ENCRYPTION_KEY must be set in production.",
      );
    }
    secretMaterial =
      env.IP_HASH_PEPPER?.trim() || "gateward-local-dev-totp-enc-key";
  }

  return importTotpAesKeyFromMaterial(secretMaterial);
}

async function derivePreviousTotpMasterAesKey(
  env: Record<string, string | undefined> = process.env,
): Promise<CryptoKey | null> {
  const current =
    env.TOTP_SECRET_ENCRYPTION_KEY?.trim() ||
    env.WEBHOOK_SECRET_ENCRYPTION_KEY?.trim();
  const previous =
    env.TOTP_SECRET_ENCRYPTION_KEY_PREVIOUS?.trim() ||
    env.WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS?.trim();
  if (!previous || previous === PLACEHOLDER_KEY || previous === current) {
    return null;
  }
  return importTotpAesKeyFromMaterial(previous);
}

function buildTotpSecretAad(userId: string): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(`${TOTP_SECRET_AAD_PREFIX}:${userId}`);
}

/**
 * Encrypts a user's Base32 TOTP secret at rest using AES-256-GCM bound to `userId` AAD.
 * Returns `[12B IV][ciphertext][16B GCM tag]`.
 */
export async function encryptTotpSecret(
  userId: string,
  secretBase32: string,
  env: Record<string, string | undefined> = process.env,
): Promise<Uint8Array<ArrayBuffer>> {
  const aesKey = await deriveTotpMasterAesKey(env);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: buildTotpSecretAad(userId),
      tagLength: 128,
    },
    aesKey,
    utf8Encoder.encode(secretBase32),
  );
  const ct = new Uint8Array(encrypted);
  const out = new Uint8Array(iv.byteLength + ct.byteLength);
  out.set(iv, 0);
  out.set(ct, iv.byteLength);
  return out;
}

/**
 * Decrypts and authenticates an encrypted TOTP secret bound to `userId`.
 * Supports dual-key rotation via `*_PREVIOUS` decrypt-only fallback.
 */
export async function decryptTotpSecret(
  userId: string,
  secretCiphertext: Uint8Array,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  if (secretCiphertext.byteLength < AES_GCM_IV_BYTES + 16) {
    throw new Error("Encrypted TOTP secret is malformed.");
  }
  const aesKey = await deriveTotpMasterAesKey(env);
  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  iv.set(secretCiphertext.subarray(0, AES_GCM_IV_BYTES));
  const ct = new Uint8Array(secretCiphertext.byteLength - AES_GCM_IV_BYTES);
  ct.set(secretCiphertext.subarray(AES_GCM_IV_BYTES));
  const aad = buildTotpSecretAad(userId);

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
  } catch {
    const previousKey = await derivePreviousTotpMasterAesKey(env);
    if (!previousKey) {
      throw new Error("Unable to decrypt stored TOTP secret.");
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
