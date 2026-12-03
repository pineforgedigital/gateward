import { createHash, createHmac, randomBytes } from "node:crypto";
import { encodeBase64Url } from "@/lib/crypto";
import { resolveIpHashPepper } from "@/lib/security/ip-hash";

export const PASSWORD_RESET_TTL_MINUTES = 30;
export const EMAIL_CHANGE_TTL_MINUTES = 30;

/**
 * Generates an unpadded 256-bit Base64URL single-use lifecycle token.
 */
export function generateOpaqueToken(): string {
  return encodeBase64Url(new Uint8Array(randomBytes(32)));
}

/**
 * Computes the deterministic SHA-256 hex digest of a raw token for Postgres persistence.
 */
export function hashOpaqueToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/**
 * Computes a deterministic salted HMAC-SHA-256 hex prefix for email-scoped rate limits.
 */
export function hashEmailForRateLimit(normalizedEmail: string): string {
  const pepper = resolveIpHashPepper();
  return createHmac("sha256", pepper)
    .update(`rate-limit-email:${normalizedEmail.trim().toLowerCase()}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

/**
 * Checks whether a single-use lifecycle token has not been consumed and has not expired.
 */
export function isTokenUsable(
  record: {
    expiresAt: Date | string;
    consumedAt: Date | string | null;
  },
  nowMs: number = Date.now(),
): boolean {
  if (record.consumedAt !== null) {
    return false;
  }
  const expiresMs =
    typeof record.expiresAt === "string"
      ? new Date(record.expiresAt).getTime()
      : record.expiresAt.getTime();
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}
