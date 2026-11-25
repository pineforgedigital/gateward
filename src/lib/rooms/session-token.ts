import { createHmac, timingSafeEqual } from "node:crypto";

export const ROOM_TOKEN_HEADER = "x-gateward-room-token";
export const ROOM_TOKEN_TTL_SECONDS = 1800; // 30 minutes
const DEV_FALLBACK_PEPPER = "gateward-dev-only-ip-hash-pepper-do-not-use-prod";
const PLACEHOLDER_PEPPER = "replace-with-32-byte-random-hex";
const ROOM_TOKEN_DOMAIN = "gateward-room-session-v1";

function resolveRoomTokenSecret(overrideSecret?: string): string {
  const candidate =
    overrideSecret?.trim() || process.env.IP_HASH_PEPPER?.trim();
  const isProd = process.env.NODE_ENV === "production";

  if (candidate && candidate !== PLACEHOLDER_PEPPER) {
    return candidate;
  }
  if (!isProd) {
    return DEV_FALLBACK_PEPPER;
  }
  throw new Error(
    "IP_HASH_PEPPER must be configured with a strong secret in production.",
  );
}

function computeRoomMacB64u(
  secret: string,
  roomId: string,
  expUnixSec: number,
): string {
  return createHmac("sha256", secret)
    .update(`${ROOM_TOKEN_DOMAIN}:${roomId}:${expUnixSec}`, "utf8")
    .digest("base64url");
}

/**
 * Mints a short-lived stateless HMAC-SHA-256 session token authorizing a guest
 * (who proved knowledge of `#<roomKey>` + optional PIN) to read/write in `roomId`.
 */
export function createRoomSessionToken(
  roomId: string,
  options?: { nowSec?: number; ttlSeconds?: number; secret?: string },
): string {
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlSeconds = options?.ttlSeconds ?? ROOM_TOKEN_TTL_SECONDS;
  const expUnixSec = nowSec + ttlSeconds;
  const secret = resolveRoomTokenSecret(options?.secret);
  const macB64u = computeRoomMacB64u(secret, roomId, expUnixSec);
  return `v1.${expUnixSec}.${macB64u}`;
}

/**
 * Constant-time verification of a stateless guest `room_token` bound to `roomId`.
 */
export function verifyRoomSessionToken(
  token: string,
  roomId: string,
  options?: { nowSec?: number; secret?: string },
): boolean {
  if (typeof token !== "string") {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    return false;
  }
  const expStr = parts[1] ?? "";
  const providedMac = parts[2] ?? "";
  if (!/^\d+$/.test(expStr) || !/^[A-Za-z0-9_-]+$/.test(providedMac)) {
    return false;
  }

  const expUnixSec = Number.parseInt(expStr, 10);
  if (!Number.isSafeInteger(expUnixSec) || expUnixSec <= 0) {
    return false;
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  if (expUnixSec < nowSec) {
    return false;
  }

  try {
    const secret = resolveRoomTokenSecret(options?.secret);
    const expectedMac = computeRoomMacB64u(secret, roomId, expUnixSec);
    const expectedBuf = Buffer.from(expectedMac, "utf8");
    const providedBuf = Buffer.from(providedMac, "utf8");
    if (
      expectedBuf.byteLength === 0 ||
      expectedBuf.byteLength !== providedBuf.byteLength
    ) {
      return false;
    }
    return timingSafeEqual(expectedBuf, providedBuf);
  } catch {
    return false;
  }
}
