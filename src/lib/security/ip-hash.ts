import { createHmac } from "node:crypto";

const DEV_FALLBACK_PEPPER = "gateward-dev-only-ip-hash-pepper-do-not-use-prod";
const PLACEHOLDER_PEPPER = "replace-with-32-byte-random-hex";

function resolveIpHashPepper(overridePepper?: string): string {
  const candidate = overridePepper?.trim() || process.env.IP_HASH_PEPPER?.trim();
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

/**
 * Extracts the client IP from proxy headers without persisting or logging the raw value.
 */
export function extractClientIp(headers: Headers): string {
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstHop = forwardedFor.split(",")[0]?.trim();
    if (firstHop) {
      return firstHop;
    }
  }

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  return "unknown";
}

/**
 * Computes a salted HMAC-SHA-256 hex digest of a client IP for `audit_events`.
 */
export function hashIp(ip: string, pepper?: string): string {
  const resolvedPepper = resolveIpHashPepper(pepper);
  return createHmac("sha256", resolvedPepper).update(ip, "utf8").digest("hex");
}

/**
 * Extracts and hashes the request's client IP so raw IPs are never stored.
 */
export function hashClientIp(request: Request): string {
  return hashIp(extractClientIp(request.headers));
}
