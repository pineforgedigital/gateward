import { NextRequest, NextResponse } from "next/server";
import {
  buildSecurityHeaders,
  generateNonce,
  resolveStorageOrigin,
} from "@/lib/security/csp";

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

  const securityHeaders = buildSecurityHeaders({
    nonce,
    isDev,
    storageOrigin,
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
