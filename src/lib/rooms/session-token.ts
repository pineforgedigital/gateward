import { createHmac, timingSafeEqual } from "node:crypto";

export const ROOM_TOKEN_HEADER = "x-gateward-room-token";
export const ROOM_TOKEN_TTL_SECONDS = 1800; // 30 minutes
const DEV_FALLBACK_PEPPER = "gateward-dev-only-ip-hash-pepper-do-not-use-prod";
const PLACEHOLDER_PEPPER = "replace-with-32-byte-random-hex";
const ROOM_TOKEN_DOMAIN_V1 = "gateward-room-session-v1";
const ROOM_TOKEN_DOMAIN_V2 = "gateward-room-session-v2";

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

function computeRoomMacV1(
  secret: string,
  roomId: string,
  expUnixSec: number,
): string {
  return createHmac("sha256", secret)
    .update(`${ROOM_TOKEN_DOMAIN_V1}:${roomId}:${expUnixSec}`, "utf8")
    .digest("base64url");
}

function computeRoomMacV2(
  secret: string,
  roomId: string,
  tokenEpoch: number,
  expUnixSec: number,
): string {
  return createHmac("sha256", secret)
    .update(`${ROOM_TOKEN_DOMAIN_V2}:${roomId}:${tokenEpoch}:${expUnixSec}`, "utf8")
    .digest("base64url");
}

function safeEqualUtf8(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (
    expectedBuf.byteLength === 0 ||
    expectedBuf.byteLength !== providedBuf.byteLength
  ) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Mints a short-lived stateless HMAC-SHA-256 session token bound to `roomId` and `tokenEpoch`,
 * allowing immediate revocation of guest sessions whenever a room's PIN rotates.
 */
export function createRoomSessionToken(
  roomId: string,
  options?: {
    nowSec?: number;
    ttlSeconds?: number;
    secret?: string;
    tokenEpoch?: number;
  },
): string {
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlSeconds = options?.ttlSeconds ?? ROOM_TOKEN_TTL_SECONDS;
  const tokenEpoch = options?.tokenEpoch ?? 1;
  const expUnixSec = nowSec + ttlSeconds;
  const secret = resolveRoomTokenSecret(options?.secret);
  const macB64u = computeRoomMacV2(secret, roomId, tokenEpoch, expUnixSec);
  return `v2.${tokenEpoch}.${expUnixSec}.${macB64u}`;
}

/**
 * Constant-time verification of a stateless guest `room_token` bound to `roomId` and `expectedEpoch`.
 */
export function verifyRoomSessionToken(
  token: string,
  roomId: string,
  options?: {
    nowSec?: number;
    secret?: string;
    expectedEpoch?: number;
  },
): boolean {
  if (typeof token !== "string") {
    return false;
  }

  const expectedEpoch = options?.expectedEpoch ?? 1;
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const parts = token.split(".");

  if (parts.length === 4 && parts[0] === "v2") {
    const epochStr = parts[1] ?? "";
    const expStr = parts[2] ?? "";
    const providedMac = parts[3] ?? "";
    if (
      !/^\d+$/.test(epochStr) ||
      !/^\d+$/.test(expStr) ||
      !/^[A-Za-z0-9_-]+$/.test(providedMac)
    ) {
      return false;
    }

    const tokenEpoch = Number.parseInt(epochStr, 10);
    const expUnixSec = Number.parseInt(expStr, 10);
    if (
      !Number.isSafeInteger(tokenEpoch) ||
      tokenEpoch < 1 ||
      tokenEpoch !== expectedEpoch ||
      !Number.isSafeInteger(expUnixSec) ||
      expUnixSec <= 0 ||
      expUnixSec < nowSec
    ) {
      return false;
    }

    try {
      const secret = resolveRoomTokenSecret(options?.secret);
      const expectedMac = computeRoomMacV2(
        secret,
        roomId,
        tokenEpoch,
        expUnixSec,
      );
      return safeEqualUtf8(expectedMac, providedMac);
    } catch {
      return false;
    }
  }

  // Legacy v1 token fallback (only accepted before the first PIN rotation, i.e., epoch === 1).
  if (parts.length === 3 && parts[0] === "v1" && expectedEpoch === 1) {
    const expStr = parts[1] ?? "";
    const providedMac = parts[2] ?? "";
    if (!/^\d+$/.test(expStr) || !/^[A-Za-z0-9_-]+$/.test(providedMac)) {
      return false;
    }
    const expUnixSec = Number.parseInt(expStr, 10);
    if (!Number.isSafeInteger(expUnixSec) || expUnixSec <= 0 || expUnixSec < nowSec) {
      return false;
    }
    try {
      const secret = resolveRoomTokenSecret(options?.secret);
      const expectedMac = computeRoomMacV1(secret, roomId, expUnixSec);
      return safeEqualUtf8(expectedMac, providedMac);
    } catch {
      return false;
    }
  }

  return false;
}
