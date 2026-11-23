import { createHash, timingSafeEqual } from "node:crypto";

const PLACEHOLDER_CRON_SECRET = "replace-with-32-byte-random-hex";

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Verifies an `Authorization: Bearer <CRON_SECRET>` header in constant time
 * by comparing SHA-256 digests with `crypto.timingSafeEqual`.
 */
export function verifyCronBearerToken(
  authorizationHeader: string | null,
  expectedSecretOverride?: string,
): boolean {
  const expected =
    expectedSecretOverride?.trim() || process.env.CRON_SECRET?.trim() || "";
  if (!expected || expected === PLACEHOLDER_CRON_SECRET) {
    return false;
  }

  if (!authorizationHeader) {
    return false;
  }

  const match = authorizationHeader.trim().match(/^Bearer\s+(\S+)$/i);
  const candidate = match?.[1];
  if (!candidate) {
    return false;
  }

  return timingSafeEqual(sha256Digest(candidate), sha256Digest(expected));
}
