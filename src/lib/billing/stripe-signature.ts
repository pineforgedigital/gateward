import { timingSafeEqual } from "node:crypto";

export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export interface ParsedStripeSignatureHeader {
  readonly timestamp: number;
  readonly v1Signatures: readonly string[];
}

export interface SignedStripeWebhookPayload {
  readonly timestamp: number;
  readonly signatureHex: string;
  readonly header: string;
}

const utf8Encoder = new TextEncoder();

function bytesToLowerHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

async function computeHmacSha256Hex(
  secret: string,
  signedPayload: string,
): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    utf8Encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    utf8Encoder.encode(signedPayload),
  );
  return bytesToLowerHex(sig);
}

/**
 * Signs a raw Stripe webhook payload body (`t=<unix>,v1=<hex>`) using native Web Crypto.
 */
export async function signStripeWebhookPayload(
  secret: string,
  rawBody: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): Promise<SignedStripeWebhookPayload> {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const signatureHex = await computeHmacSha256Hex(secret, signedPayload);
  return {
    timestamp: timestampSec,
    signatureHex,
    header: `t=${timestampSec},v1=${signatureHex}`,
  };
}

/**
 * Parses a `Stripe-Signature` header supporting multiple `v1` entries for secret rotation.
 */
export function parseStripeSignatureHeader(
  headerValue: string | null | undefined,
): ParsedStripeSignatureHeader | null {
  if (!headerValue) {
    return null;
  }

  let timestamp: number | null = null;
  const v1Signatures: string[] = [];

  for (const part of headerValue.split(",")) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();

    if (key === "t" && /^\d+$/.test(val)) {
      const parsed = Number.parseInt(val, 10);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        timestamp = parsed;
      }
    } else if (key === "v1" && /^[0-9a-fA-F]{64}$/.test(val)) {
      v1Signatures.push(val.toLowerCase());
    }
  }

  if (timestamp === null || v1Signatures.length === 0) {
    return null;
  }

  return { timestamp, v1Signatures };
}

/**
 * Verifies a `Stripe-Signature` header using native Web Crypto HMAC-SHA-256,
 * constant-time digest comparison, and strict 300s timestamp replay protection.
 */
export async function verifyStripeWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string | null | undefined,
  options?: {
    nowSec?: number;
    toleranceSeconds?: number;
  },
): Promise<{ ok: true; timestamp: number } | { ok: false; reason: string }> {
  if (!secret.trim()) {
    return { ok: false, reason: "Stripe webhook secret is not configured." };
  }

  const parsed = parseStripeSignatureHeader(signatureHeader);
  if (!parsed) {
    return { ok: false, reason: "Missing or malformed Stripe-Signature header." };
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const tolerance =
    options?.toleranceSeconds ?? STRIPE_SIGNATURE_TOLERANCE_SECONDS;

  if (Math.abs(nowSec - parsed.timestamp) > tolerance) {
    return {
      ok: false,
      reason: "Stripe-Signature timestamp is outside replay tolerance window.",
    };
  }

  const expectedHex = await computeHmacSha256Hex(
    secret,
    `${parsed.timestamp}.${rawBody}`,
  );
  const expectedBuf = Buffer.from(expectedHex, "hex");

  for (const candidateHex of parsed.v1Signatures) {
    const candidateBuf = Buffer.from(candidateHex, "hex");
    if (
      candidateBuf.byteLength === expectedBuf.byteLength &&
      timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return { ok: true, timestamp: parsed.timestamp };
    }
  }

  return { ok: false, reason: "Stripe-Signature HMAC verification failed." };
}
