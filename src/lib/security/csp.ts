export interface CspOptions {
  nonce: string;
  isDev: boolean;
  storageOrigin: string | null;
  additionalConnectOrigins?: readonly string[];
  allowByosHttpsConnect?: boolean;
  allowInsecureLocalStorage?: boolean;
  allowStripeBilling?: boolean;
}

/**
 * Generates a fresh 128-bit cryptographic nonce encoded as Base64
 * for per-request Content Security Policy enforcement.
 */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Extracts a validated origin (scheme + host + port) from S3_PUBLIC_ENDPOINT
 * so untrusted env values cannot inject extra CSP directives.
 */
export function resolveStorageOrigin(
  endpoint: string | undefined,
  isDev: boolean,
): string | null {
  const candidate = endpoint?.trim() || (isDev ? "http://localhost:9000" : "");
  if (!candidate) {
    return null;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && !(isDev && parsed.protocol === "http:")) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/i;

/**
 * Derives the virtual-hosted S3/R2 bucket origin (e.g. `https://<bucket>.<account>.r2.cloudflarestorage.com`)
 * so CSP `connect-src` allows presigned browser PUT/GET requests even before entering `/app`.
 */
export function resolveVirtualHostedStorageOrigin(
  endpoint: string | undefined,
  bucket: string | undefined,
  isDev: boolean,
): string | null {
  const baseOrigin = resolveStorageOrigin(endpoint, isDev);
  const cleanBucket = bucket?.trim();
  if (!baseOrigin || !cleanBucket || !BUCKET_NAME_RE.test(cleanBucket)) {
    return null;
  }

  try {
    const parsed = new URL(baseOrigin);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
      host.includes(":") ||
      host.startsWith(`${cleanBucket.toLowerCase()}.`)
    ) {
      return null;
    }
    return `${parsed.protocol}//${cleanBucket}.${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Parses comma-separated validated origins for BYOS CSP `connect-src`.
 */
export function resolveAdditionalStorageOrigins(
  rawCsv: string | undefined,
  isDev: boolean,
): string[] {
  if (!rawCsv) return [];
  const results = new Set<string>();
  for (const part of rawCsv.split(",")) {
    const origin = resolveStorageOrigin(part, isDev);
    if (origin) {
      results.add(origin);
    }
  }
  return Array.from(results);
}

/**
 * Builds the strict Content-Security-Policy header value specified in docs/03-THREAT-MODEL.md.
 */
export function buildContentSecurityPolicy({
  nonce,
  isDev,
  storageOrigin,
  additionalConnectOrigins = [],
  allowByosHttpsConnect = false,
  allowInsecureLocalStorage = false,
  allowStripeBilling = false,
}: CspOptions): string {
  const scriptSrc = [
    isDev
      ? `'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval'`
      : `'nonce-${nonce}' 'strict-dynamic'`,
    ...(allowStripeBilling ? ["https://js.stripe.com"] : []),
  ].join(" ");

  const styleSrc =
    isDev || allowStripeBilling
      ? `'self' 'unsafe-inline'`
      : `'self' 'nonce-${nonce}'`;

  const connectSet = new Set<string>(["'self'"]);
  if (storageOrigin) {
    connectSet.add(storageOrigin);
  }
  for (const origin of additionalConnectOrigins) {
    if (origin) {
      connectSet.add(origin);
    }
  }
  if (allowByosHttpsConnect) {
    connectSet.add("https:");
  }
  if (allowStripeBilling) {
    connectSet.add("https://api.stripe.com");
    connectSet.add("https://r.stripe.com");
    connectSet.add("https://m.stripe.network");
  }
  if (isDev) {
    connectSet.add("ws://localhost:3000");
    connectSet.add("ws://127.0.0.1:3000");
  }
  const connectSources = Array.from(connectSet);
  const frameSources = allowStripeBilling
    ? "blob: https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://m.stripe.network"
    : "blob:";
  const imgSources = allowStripeBilling
    ? "'self' blob: data: https://*.stripe.com"
    : "'self' blob: data:";

  const directives = [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    `img-src ${imgSources}`,
    "font-src 'self'",
    `connect-src ${connectSources.join(" ")}`,
    `frame-src ${frameSources}`,
    "worker-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ];

  if (!isDev && !allowInsecureLocalStorage) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

/**
 * Builds the complete set of HTTP security headers for Gateward responses.
 */
export function buildSecurityHeaders(options: CspOptions): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Security-Policy": buildContentSecurityPolicy(options),
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": options.allowStripeBilling
      ? "same-origin-allow-popups"
      : "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };

  if (!options.isDev && !options.allowInsecureLocalStorage) {
    headers["Strict-Transport-Security"] =
      "max-age=63072000; includeSubDomains; preload";
  }

  return headers;
}
