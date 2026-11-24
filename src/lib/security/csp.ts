export interface CspOptions {
  nonce: string;
  isDev: boolean;
  storageOrigin: string | null;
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

/**
 * Builds the strict Content-Security-Policy header value specified in docs/03-THREAT-MODEL.md.
 */
export function buildContentSecurityPolicy({
  nonce,
  isDev,
  storageOrigin,
}: CspOptions): string {
  const scriptSrc = isDev
    ? `'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval'`
    : `'nonce-${nonce}' 'strict-dynamic'`;

  const styleSrc = isDev
    ? `'self' 'unsafe-inline'`
    : `'self' 'nonce-${nonce}'`;

  const connectSources = ["'self'"];
  if (storageOrigin) {
    connectSources.push(storageOrigin);
  }
  if (isDev) {
    connectSources.push("ws://localhost:3000", "ws://127.0.0.1:3000");
  }

  const directives = [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src ${connectSources.join(" ")}`,
    "frame-src blob:",
    "worker-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ];

  if (!isDev) {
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
  };

  if (!options.isDev) {
    headers["Strict-Transport-Security"] =
      "max-age=63072000; includeSubDomains; preload";
  }

  return headers;
}
