import { NextRequest, NextResponse } from "next/server";
import {
  buildSecurityHeaders,
  generateNonce,
  resolveAdditionalStorageOrigins,
  resolveStorageOrigin,
} from "@/lib/security/csp";
import { isDevLoopbackStorageAllowed } from "@/lib/security/ssrf";

/**
 * Applies a fresh per-request CSP nonce and hardened security headers
 * across all dynamic pages and API routes.
 */
export function proxy(request: NextRequest): NextResponse {
  const isDev = process.env.NODE_ENV !== "production";
  const nonce = generateNonce();
  const storageOrigin = resolveStorageOrigin(
    process.env.S3_PUBLIC_ENDPOINT,
    isDev,
  );
  const additionalConnectOrigins = resolveAdditionalStorageOrigins(
    process.env.BYOS_ALLOWED_STORAGE_ORIGINS,
    isDev,
  );
  if (isDevLoopbackStorageAllowed()) {
    additionalConnectOrigins.push("http://localhost:9000", "http://127.0.0.1:9000");
  }
  const pathname = request.nextUrl.pathname;
  const allowByosHttpsConnect =
    pathname.startsWith("/u/") ||
    pathname.startsWith("/d/") ||
    pathname.startsWith("/app");

  const securityHeaders = buildSecurityHeaders({
    nonce,
    isDev,
    storageOrigin,
    additionalConnectOrigins,
    allowByosHttpsConnect,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(
    "Content-Security-Policy",
    securityHeaders["Content-Security-Policy"] ?? "",
  );

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  for (const [header, value] of Object.entries(securityHeaders)) {
    response.headers.set(header, value);
  }

  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
