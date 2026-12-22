import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";

export const BACKUP_MAGIC = Buffer.from("GWBK", "ascii");
export const BACKUP_VERSION = 0x01;
export const BACKUP_SALT_BYTES = 16;
export const BACKUP_IV_BYTES = 12;
export const BACKUP_TAG_BYTES = 16;
export const BACKUP_HEADER_BYTES =
  BACKUP_MAGIC.byteLength + 1 + BACKUP_SALT_BYTES + BACKUP_IV_BYTES + BACKUP_TAG_BYTES;
export const MIN_BACKUP_KEY_LENGTH = 24;

const BACKUP_KEY_PREFIX = "backups/";
const BACKUP_KEY_SUFFIX = ".dump.gwbk";
const MS_PER_DAY = 86_400_000;

/**
 * Derives a 256-bit AES-GCM key from the backup passphrase using scrypt.
 * Caller is responsible for zeroing the returned Buffer in a finally block.
 */
export function deriveBackupKey(secret, salt) {
  const trimmed = typeof secret === "string" ? secret.trim() : "";
  if (trimmed.length < MIN_BACKUP_KEY_LENGTH) {
    throw new Error(
      `DB_BACKUP_ENCRYPTION_KEY must be at least ${MIN_BACKUP_KEY_LENGTH} characters long.`,
    );
  }
  if (trimmed.toLowerCase().startsWith("replace-with-")) {
    throw new Error(
      "DB_BACKUP_ENCRYPTION_KEY is still set to a placeholder value. Generate a real 32-byte hex key.",
    );
  }
  if (!Buffer.isBuffer(salt) || salt.byteLength !== BACKUP_SALT_BYTES) {
    throw new Error(`Backup salt must be exactly ${BACKUP_SALT_BYTES} bytes.`);
  }
  return scryptSync(trimmed, salt, 32, { N: 16384, r: 8, p: 1 });
}

/**
 * Encrypts a database dump Buffer into an authenticated GWBK v1 envelope:
 * [MAGIC(4) | VERSION(1) | SALT(16) | IV(12) | TAG(16) | CIPHERTEXT]
 */
export function encryptBackupBuffer(plaintextBuffer, secret) {
  if (!Buffer.isBuffer(plaintextBuffer)) {
    throw new Error("plaintextBuffer must be a Buffer.");
  }

  const salt = randomBytes(BACKUP_SALT_BYTES);
  const iv = randomBytes(BACKUP_IV_BYTES);
  const versionByte = Buffer.from([BACKUP_VERSION]);
  const aad = Buffer.concat([BACKUP_MAGIC, versionByte, salt]);
  const key = deriveBackupKey(secret, salt);

  try {
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([
      cipher.update(plaintextBuffer),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([BACKUP_MAGIC, versionByte, salt, iv, authTag, ciphertext]);
  } finally {
    key.fill(0);
  }
}

/**
 * Verifies and decrypts an authenticated GWBK v1 backup envelope.
 * Throws on any header mismatch, wrong key, or tampered byte.
 */
export function decryptBackupBuffer(envelopeBuffer, secret) {
  if (!Buffer.isBuffer(envelopeBuffer) || envelopeBuffer.byteLength < BACKUP_HEADER_BYTES) {
    throw new Error("Backup file is missing or shorter than a valid GWBK header.");
  }

  const magic = envelopeBuffer.subarray(0, 4);
  if (!magic.equals(BACKUP_MAGIC)) {
    throw new Error("Invalid backup header magic (expected GWBK).");
  }

  const version = envelopeBuffer.readUInt8(4);
  if (version !== BACKUP_VERSION) {
    throw new Error(`Unsupported backup envelope version: ${version}.`);
  }

  const saltStart = 5;
  const ivStart = saltStart + BACKUP_SALT_BYTES;
  const tagStart = ivStart + BACKUP_IV_BYTES;
  const dataStart = tagStart + BACKUP_TAG_BYTES;

  const salt = envelopeBuffer.subarray(saltStart, ivStart);
  const iv = envelopeBuffer.subarray(ivStart, tagStart);
  const authTag = envelopeBuffer.subarray(tagStart, dataStart);
  const ciphertext = envelopeBuffer.subarray(dataStart);
  const aad = envelopeBuffer.subarray(0, ivStart);

  const key = deriveBackupKey(secret, salt);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } finally {
    key.fill(0);
  }
}

export function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Selects expired backup object keys older than `retentionDays`.
 * Always preserves the newest backup snapshot even if it exceeds the retention window.
 */
export function selectExpiredBackupKeys(objects, nowMs, retentionDays) {
  if (!Array.isArray(objects) || objects.length === 0) {
    return [];
  }
  const days = Math.max(1, Math.floor(retentionDays));
  const cutoffMs = nowMs - days * MS_PER_DAY;

  const valid = objects
    .filter(
      (obj) =>
        obj &&
        typeof obj.key === "string" &&
        obj.key.startsWith(BACKUP_KEY_PREFIX) &&
        obj.key.endsWith(BACKUP_KEY_SUFFIX) &&
        Number.isFinite(obj.lastModifiedMs),
    )
    .sort((a, b) => b.lastModifiedMs - a.lastModifiedMs);

  // Never delete the newest backup snapshot.
  const candidates = valid.slice(1);
  return candidates
    .filter((obj) => obj.lastModifiedMs < cutoffMs)
    .map((obj) => obj.key);
}

/**
 * Loads `.env.local` and `.env` without overwriting existing process.env variables.
 */
export function loadLocalEnvFiles(repoRoot = process.cwd()) {
  for (const name of [".env.local", ".env"]) {
    const filePath = path.join(repoRoot, name);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const withoutExport = trimmed.startsWith("export ")
        ? trimmed.slice("export ".length).trim()
        : trimmed;
      const eqIndex = withoutExport.indexOf("=");
      if (eqIndex <= 0) continue;
      const key = withoutExport.slice(0, eqIndex).trim();
      let value = withoutExport.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

const NODE_PG_ONLY_PARAMS = new Set(["uselibpqcompat", "pgbouncer"]);

/**
 * Removes Node `pg`-specific query parameters (e.g. `uselibpqcompat`) that
 * native libpq tools (`pg_dump`, `pg_restore`) reject as invalid URI parameters.
 */
export function normalizeLibpqUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (NODE_PG_ONLY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}
