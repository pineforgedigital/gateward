import { NextRequest, NextResponse } from "next/server";
import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import {
  getSystemSettings,
  isMaintenanceExemptPath,
  renderMaintenanceHtml,
} from "@/lib/operator/settings";
import {
  CUSTOM_HOSTNAME_HEADER,
  CUSTOM_ORG_ID_HEADER,
  resolveVerifiedCustomDomainOrgId,
} from "@/lib/orgs/domains";
import {
  buildSecurityHeaders,
  generateNonce,
  resolveAdditionalStorageOrigins,
  resolveStorageOrigin,
} from "@/lib/security/csp";
import { isDevLoopbackStorageAllowed } from "@/lib/security/ssrf";

/**
 * Applies a fresh per-request CSP nonce, hardened security headers, and verified
 * multi-tenant custom domain context across all dynamic pages and API routes.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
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
  const allowLoopbackStorage = isDevLoopbackStorageAllowed();
  if (allowLoopbackStorage) {
    additionalConnectOrigins.push("http://localhost:9000", "http://127.0.0.1:9000");
  }
  const pathname = request.nextUrl.pathname;
  const allowByosHttpsConnect =
    pathname.startsWith("/u/") ||
    pathname.startsWith("/d/") ||
    pathname.startsWith("/r/") ||
    pathname.startsWith("/app");

  const securityHeaders = buildSecurityHeaders({
    nonce,
    isDev,
    storageOrigin,
    additionalConnectOrigins,
    allowByosHttpsConnect,
    allowInsecureLocalStorage: allowLoopbackStorage,
  });

  const requestHeaders = new Headers(request.headers);
  // Strip any untrusted client-supplied custom-domain headers before resolving Host.
  requestHeaders.delete(CUSTOM_ORG_ID_HEADER);
  requestHeaders.delete(CUSTOM_HOSTNAME_HEADER);

  const resolvedTenant = await resolveVerifiedCustomDomainOrgId(
    request.headers.get("host"),
  );
  if (resolvedTenant) {
    requestHeaders.set(CUSTOM_ORG_ID_HEADER, resolvedTenant.orgId);
    requestHeaders.set(CUSTOM_HOSTNAME_HEADER, resolvedTenant.hostname);
  }

  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(
    "Content-Security-Policy",
    securityHeaders["Content-Security-Policy"] ?? "",
  );

  const systemSettings = await getSystemSettings();
  if (systemSettings.maintenanceMode && !isMaintenanceExemptPath(pathname)) {
    const isOperator = await isRequestFromVerifiedOperator(request);
    if (!isOperator) {
      const maintenanceMsg =
        systemSettings.maintenanceMessage ||
        "Gateward is undergoing scheduled maintenance. Please try again shortly.";

      if (pathname.startsWith("/api/")) {
        const res = NextResponse.json(
          { error: maintenanceMsg, code: "MAINTENANCE_MODE" },
          { status: 503 },
        );
        for (const [header, value] of Object.entries(securityHeaders)) {
          res.headers.set(header, value);
        }
        res.headers.set("Cache-Control", "no-store");
        res.headers.set("Retry-After", "300");
        return res;
      }

      const res = new NextResponse(
        renderMaintenanceHtml(systemSettings.maintenanceMessage, nonce),
        {
          status: 503,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Retry-After": "300",
          },
        },
      );
      for (const [header, value] of Object.entries(securityHeaders)) {
        res.headers.set(header, value);
      }
      return res;
    }
  }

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
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
