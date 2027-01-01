import { NextRequest, NextResponse } from "next/server";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import {
  getMaintenanceState,
  getSystemSettings,
  isRequestBlockedByMaintenance,
  renderMaintenanceHtml,
  revokeNonOperatorSessionsForMaintenance,
} from "@/lib/operator/settings";
import {
  resolveTrustedSaasForwardedHost,
  SAAS_EDGE_SECRET_HEADER,
  SAAS_FORWARDED_HOST_HEADER,
} from "@/lib/orgs/cloudflare-hostnames";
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
  resolveVirtualHostedStorageOrigin,
} from "@/lib/security/csp";
import { isDevLoopbackStorageAllowed } from "@/lib/security/ssrf";

export const GATEWARD_PATHNAME_HEADER = "x-gateward-pathname";
export const GATEWARD_STRIPE_CSP_HEADER = "x-gateward-stripe-csp";

/**
 * Applies a fresh per-request CSP nonce, hardened security headers, verified
 * multi-tenant custom domain context, two-stage maintenance lockout (with full
 * operator immunity), and private operator sandbox preview isolation.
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
  const virtualHostedStorageOrigin = resolveVirtualHostedStorageOrigin(
    process.env.S3_PUBLIC_ENDPOINT,
    process.env.S3_BUCKET,
    isDev,
  );
  if (virtualHostedStorageOrigin) {
    additionalConnectOrigins.push(virtualHostedStorageOrigin);
  }
  const allowLoopbackStorage = isDevLoopbackStorageAllowed();
  if (allowLoopbackStorage) {
    additionalConnectOrigins.push("http://localhost:9000", "http://127.0.0.1:9000");
  }
  const pathname = request.nextUrl.pathname;
  const BYOS_CONNECT_PREFIXES = [
    "/u/",
    "/d/",
    "/r/",
    "/app/send",
    "/app/dropboxes",
    "/app/rooms",
    "/app/contacts",
  ];
  const allowByosHttpsConnect = BYOS_CONNECT_PREFIXES.some(
    (prefix) =>
      pathname === prefix ||
      pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
  );
  const allowStripeBilling =
    !isFreeOpenBetaEnabled() &&
    (pathname === "/app/billing" || pathname.startsWith("/app/billing/"));

  const securityHeaders = buildSecurityHeaders({
    nonce,
    isDev,
    storageOrigin,
    additionalConnectOrigins,
    allowByosHttpsConnect,
    allowInsecureLocalStorage: allowLoopbackStorage,
    allowStripeBilling,
  });

  const trustedSaasHost = resolveTrustedSaasForwardedHost(request.headers);
  const effectiveHost = trustedSaasHost ?? request.headers.get("host");

  // Server-side CSRF guard on state-changing browser API requests (exempts Bearer/API keys & Stripe webhook).
  const method = request.method.toUpperCase();
  if (
    pathname.startsWith("/api/") &&
    (method === "POST" ||
      method === "PUT" ||
      method === "PATCH" ||
      method === "DELETE") &&
    pathname !== "/api/billing/webhooks/stripe" &&
    !request.headers.get("authorization")
  ) {
    const secFetchSite = request.headers
      .get("sec-fetch-site")
      ?.trim()
      .toLowerCase();
    if (
      secFetchSite &&
      secFetchSite !== "same-origin" &&
      secFetchSite !== "same-site" &&
      secFetchSite !== "none"
    ) {
      const res = NextResponse.json(
        { error: "Cross-site state-changing request blocked." },
        { status: 403 },
      );
      for (const [header, value] of Object.entries(securityHeaders)) {
        res.headers.set(header, value);
      }
      res.headers.set("Cache-Control", "private, no-store");
      return res;
    }

    const originHeader = request.headers.get("origin")?.trim();
    if (originHeader) {
      const allowedOrigins = new Set<string>([
        request.nextUrl.origin.toLowerCase(),
      ]);
      const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
      if (configuredAppUrl) {
        try {
          allowedOrigins.add(new URL(configuredAppUrl).origin.toLowerCase());
        } catch {
          // Ignore malformed NEXT_PUBLIC_APP_URL here.
        }
      }
      const hostHeader = request.headers.get("host")?.trim().toLowerCase();
      if (hostHeader) {
        allowedOrigins.add(`https://${hostHeader}`);
        if (isDev || allowLoopbackStorage) {
          allowedOrigins.add(`http://${hostHeader}`);
        }
      }
      if (trustedSaasHost) {
        allowedOrigins.add(`https://${trustedSaasHost.toLowerCase()}`);
      }
      if (!allowedOrigins.has(originHeader.toLowerCase())) {
        const res = NextResponse.json(
          { error: "Cross-origin state-changing request blocked." },
          { status: 403 },
        );
        for (const [header, value] of Object.entries(securityHeaders)) {
          res.headers.set(header, value);
        }
        res.headers.set("Cache-Control", "private, no-store");
        return res;
      }
    }
  }

  const requestHeaders = new Headers(request.headers);
  // Strip any untrusted client-supplied custom-domain/pathname/CSP headers before resolving Host.
  requestHeaders.delete(CUSTOM_ORG_ID_HEADER);
  requestHeaders.delete(CUSTOM_HOSTNAME_HEADER);
  requestHeaders.delete(SAAS_FORWARDED_HOST_HEADER);
  requestHeaders.delete(SAAS_EDGE_SECRET_HEADER);
  requestHeaders.delete(GATEWARD_PATHNAME_HEADER);
  requestHeaders.delete(GATEWARD_STRIPE_CSP_HEADER);
  requestHeaders.set(GATEWARD_PATHNAME_HEADER, pathname);
  if (allowStripeBilling) {
    requestHeaders.set(GATEWARD_STRIPE_CSP_HEADER, "1");
  }

  const resolvedTenant = await resolveVerifiedCustomDomainOrgId(effectiveHost);
  if (resolvedTenant) {
    requestHeaders.set(CUSTOM_ORG_ID_HEADER, resolvedTenant.orgId);
    requestHeaders.set(CUSTOM_HOSTNAME_HEADER, resolvedTenant.hostname);
  }

  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(
    "Content-Security-Policy",
    securityHeaders["Content-Security-Policy"] ?? "",
  );

  // Health checks are always maintenance-exempt and do not need operator/settings DB work.
  if (pathname === "/api/health") {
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

  const { live, effective, operator } =
    await getEffectiveSystemSettingsForRequest(request);

  let currentLive = live;
  const nowMs = Date.now();
  if (
    getMaintenanceState(currentLive, nowMs) === "active" &&
    currentLive.maintenanceRevokeSessions &&
    !currentLive.maintenanceSessionsRevokedAt
  ) {
    await revokeNonOperatorSessionsForMaintenance();
    currentLive = await getSystemSettings();
  }

  const hasActiveSandbox = Boolean(
    operator.isVerifiedOperator && operator.sandbox,
  );
  const liveMaintenanceState = getMaintenanceState(currentLive, nowMs);
  const sandboxMaintenanceState = hasActiveSandbox
    ? getMaintenanceState(effective, nowMs)
    : "off";

  const shouldLockLiveVisitor =
    !operator.isVerifiedOperator &&
    liveMaintenanceState === "active" &&
    isRequestBlockedByMaintenance(
      pathname,
      method,
      currentLive.maintenanceScope,
    );

  const shouldLockSandboxPreview =
    hasActiveSandbox &&
    sandboxMaintenanceState === "active" &&
    isRequestBlockedByMaintenance(pathname, method, effective.maintenanceScope);

  if (shouldLockLiveVisitor || shouldLockSandboxPreview) {
    const activeScope = shouldLockSandboxPreview
      ? effective.maintenanceScope
      : currentLive.maintenanceScope;
    const activeEndsAt = shouldLockSandboxPreview
      ? effective.maintenanceEndsAt
      : currentLive.maintenanceEndsAt;
    const maintenanceMsg =
      (shouldLockSandboxPreview
        ? effective.maintenanceMessage
        : currentLive.maintenanceMessage) ||
      "Gateward is undergoing scheduled maintenance. Please check back shortly.";

    if (pathname.startsWith("/api/")) {
      const res = NextResponse.json(
        {
          error: maintenanceMsg,
          code:
            activeScope === "read_only"
              ? "MAINTENANCE_READ_ONLY"
              : "MAINTENANCE_MODE",
          maintenance_scope: activeScope,
          maintenance_ends_at: activeEndsAt,
          is_sandbox: shouldLockSandboxPreview,
        },
        { status: 503 },
      );
      for (const [header, value] of Object.entries(securityHeaders)) {
        res.headers.set(header, value);
      }
      res.headers.set("Cache-Control", "private, no-store");
      res.headers.set("Retry-After", "300");
      return res;
    }

    const res = new NextResponse(
      renderMaintenanceHtml(
        shouldLockSandboxPreview
          ? effective.maintenanceMessage
          : currentLive.maintenanceMessage,
        nonce,
        {
          isSandbox: shouldLockSandboxPreview,
          endsAt: activeEndsAt,
          scope: activeScope,
        },
      ),
      {
        status: 503,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "private, no-store",
          "Retry-After": "300",
        },
      },
    );
    for (const [header, value] of Object.entries(securityHeaders)) {
      res.headers.set(header, value);
    }
    return res;
  }

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  for (const [header, value] of Object.entries(securityHeaders)) {
    response.headers.set(header, value);
  }
  const isPublicSocialImage =
    pathname === "/opengraph-image" ||
    pathname.startsWith("/opengraph-image/") ||
    pathname === "/twitter-image" ||
    pathname.startsWith("/twitter-image/") ||
    pathname === "/icon.svg" ||
    pathname === "/apple-icon" ||
    pathname.startsWith("/apple-icon/");
  if (isPublicSocialImage) {
    // Allow external link previewers (OpenGraph.xyz, Slack, Discord, X, LinkedIn)
    // to render public OG cards and brand icons while all other routes stay same-origin.
    response.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  }
  const NOINDEX_PREFIXES = [
    "/app",
    "/operator",
    "/api",
    "/d/",
    "/u/",
    "/r/",
    "/p/",
  ];
  const isNoIndexRoute =
    Boolean(resolvedTenant) ||
    NOINDEX_PREFIXES.some(
      (prefix) =>
        pathname === prefix ||
        pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
    );
  if (isNoIndexRoute) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (hasActiveSandbox) {
    response.headers.set("Cache-Control", "private, no-store");
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
