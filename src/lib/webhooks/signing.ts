/**
 * Isomorphic HMAC-SHA-256 webhook signature helpers built strictly on native Web Crypto API.
 * Format: `X-Gateward-Signature: t=<unix_seconds>,v1=<lowercase_hex_hmac_sha256>`
 * Signed message: `${timestamp}.${rawJsonBody}`
 */

export const WEBHOOK_DEFAULT_TOLERANCE_SECONDS = 300;
export const WEBHOOK_RETRY_DELAYS_SECONDS = [30, 120, 600, 3600, 21600] as const;
export const MAX_WEBHOOK_ATTEMPTS = WEBHOOK_RETRY_DELAYS_SECONDS.length;

const utf8Encoder = new TextEncoder();

function bytesToLowerHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Signs a serialized JSON webhook payload with HMAC-SHA-256 using native Web Crypto.
 */
export async function signWebhookPayload(
  secret: string,
  rawBody: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): Promise<{ timestamp: number; signature: string; header: string }> {
  const normalizedTs = Math.floor(timestampSec);
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    utf8Encoder.encode(`${normalizedTs}.${rawBody}`),
  );
  const signature = bytesToLowerHex(sigBuf);
  return {
    timestamp: normalizedTs,
    signature,
    header: `t=${normalizedTs},v1=${signature}`,
  };
}

/**
 * Parses `t=<unix_sec>,v1=<hex>` header and verifies HMAC-SHA-256 signature and timestamp replay window.
 */
export async function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string,
  options?: { nowSec?: number; toleranceSeconds?: number },
): Promise<{ valid: boolean; reason?: string; timestamp?: number }> {
  const parts = signatureHeader.split(",").map((part) => part.trim());
  let timestampStr: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of parts) {
    if (part.startsWith("t=")) {
      timestampStr = part.slice(2);
    } else if (part.startsWith("v1=")) {
      v1Signatures.push(part.slice(3).toLowerCase());
    }
  }

  if (!timestampStr || !/^\d+$/.test(timestampStr) || v1Signatures.length === 0) {
    return { valid: false, reason: "Malformed X-Gateward-Signature header." };
  }

  const timestamp = Number.parseInt(timestampStr, 10);
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds =
    options?.toleranceSeconds ?? WEBHOOK_DEFAULT_TOLERANCE_SECONDS;

  if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
    return {
      valid: false,
      timestamp,
      reason: "Webhook signature timestamp is outside the replay tolerance window.",
    };
  }

  const expected = await signWebhookPayload(secret, rawBody, timestamp);
  const matched = v1Signatures.some((candidate) =>
    constantTimeHexEqual(candidate, expected.signature),
  );
  if (!matched) {
    return {
      valid: false,
      timestamp,
      reason: "Webhook HMAC-SHA-256 signature mismatch.",
    };
  }

  return { valid: true, timestamp };
}

/**
 * Returns the exponential backoff delay in seconds before the next retry after `failedAttempts`.
 */
export function computeWebhookRetryDelaySeconds(failedAttempts: number): number {
  const clampedIndex = Math.max(
    0,
    Math.min(failedAttempts - 1, WEBHOOK_RETRY_DELAYS_SECONDS.length - 1),
  );
  return WEBHOOK_RETRY_DELAYS_SECONDS[clampedIndex] ?? 21_600;
}
