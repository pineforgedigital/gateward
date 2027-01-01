import { createHash, timingSafeEqual } from "node:crypto";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";

export const DEFAULT_CUSTOM_DOMAIN_CNAME_TARGET = "custom.gateward.dev";
export const DEFAULT_OPEN_BETA_MAX_CUSTOM_DOMAINS = 95;
export const SAAS_FORWARDED_HOST_HEADER = "x-gateward-saas-host";
export const SAAS_EDGE_SECRET_HEADER = "x-gateward-saas-secret";

const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4";
const CLOUDFLARE_TIMEOUT_MS = 10_000;
const CLOUDFLARE_STATUS_TIMEOUT_MS = 6_000;
const DISABLE_VALUES = new Set(["0", "off", "false", "unlimited"]);

export interface CloudflareHostnamesConfig {
  readonly zoneId: string;
  readonly apiToken: string;
}

export interface CloudflareEnsureResult {
  readonly configured: boolean;
  readonly created?: boolean;
  readonly cloudflareId: string | null;
  readonly status: string | null;
  readonly sslStatus: string | null;
  readonly certificateAuthority: string | null;
  readonly validationErrors: readonly string[];
}

export interface CloudflareHostnameStatus {
  readonly status: string | null;
  readonly sslStatus: string | null;
  readonly certificateAuthority: string | null;
  readonly validationErrors: readonly string[];
}

interface CloudflareApiHostnameRecord {
  id?: unknown;
  hostname?: unknown;
  status?: unknown;
  verification_errors?: unknown[];
  ssl?: {
    status?: unknown;
    certificate_authority?: unknown;
    validation_errors?: Array<{ message?: unknown }>;
  } | null;
}

interface CloudflareApiResponse<T> {
  success?: boolean;
  errors?: Array<{ message?: string; code?: number }>;
  result?: T;
}

/**
 * Returns Cloudflare for SaaS credentials when BOTH env vars are configured.
 * Returns `null` in local dev/CI so custom domain verification stays a clean no-op.
 */
export function resolveCloudflareHostnamesConfig(
  env: Record<string, string | undefined> = process.env,
): CloudflareHostnamesConfig | null {
  const zoneId = env.CLOUDFLARE_ZONE_ID?.trim();
  const apiToken = env.CLOUDFLARE_CUSTOM_HOSTNAMES_TOKEN?.trim();
  if (!zoneId || !apiToken) {
    return null;
  }
  return { zoneId, apiToken };
}

/**
 * Returns the CNAME target shown to Team admins when connecting a custom domain.
 */
export function resolveCustomDomainCnameTarget(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.CUSTOM_DOMAIN_CNAME_TARGET?.trim() ||
    env.NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET?.trim() ||
    DEFAULT_CUSTOM_DOMAIN_CNAME_TARGET
  );
}

/**
 * Returns the hard ceiling of verified custom domains across the platform.
 * Defaults to 95 in production Open Beta so Cloudflare's 100 free custom hostnames
 * are never accidentally exceeded before paid Team billing is active.
 */
export function resolveMaxGlobalCustomDomains(
  env: Record<string, string | undefined> = process.env,
): number | null {
  const raw = env.MAX_GLOBAL_CUSTOM_DOMAINS?.trim();
  if (raw) {
    if (DISABLE_VALUES.has(raw.toLowerCase())) {
      return null;
    }
    if (/^\d+$/.test(raw)) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  if (env.NODE_ENV === "production" && isFreeOpenBetaEnabled(env)) {
    return DEFAULT_OPEN_BETA_MAX_CUSTOM_DOMAINS;
  }

  return null;
}

function buildAuthHeaders(apiToken: string): HeadersInit {
  return {
    Authorization: `Bearer ${apiToken}`,
    "Content-Type": "application/json",
  };
}

function extractRecordSummary(record: CloudflareApiHostnameRecord | undefined): {
  cloudflareId: string | null;
  status: string | null;
  sslStatus: string | null;
  certificateAuthority: string | null;
  validationErrors: readonly string[];
} {
  const seen = new Set<string>();
  const validationErrors: string[] = [];
  const pushMessage = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    validationErrors.push(trimmed);
  };

  if (Array.isArray(record?.ssl?.validation_errors)) {
    for (const item of record.ssl.validation_errors) {
      pushMessage(item?.message);
    }
  }
  if (Array.isArray(record?.verification_errors)) {
    for (const item of record.verification_errors) {
      pushMessage(item);
    }
  }

  return {
    cloudflareId: typeof record?.id === "string" ? record.id : null,
    status: typeof record?.status === "string" ? record.status : null,
    sslStatus:
      typeof record?.ssl?.status === "string" ? record.ssl.status : null,
    certificateAuthority:
      typeof record?.ssl?.certificate_authority === "string"
        ? record.ssl.certificate_authority
        : null,
    validationErrors,
  };
}

/**
 * Parses the blocked Certificate Authority domain (for example `ssl.com`,
 * `pki.goog`, or `letsencrypt.org`) from Cloudflare CAA validation errors.
 */
export function extractCaaAuthorityFromErrors(
  errors: readonly string[],
): string | null {
  for (const raw of errors) {
    if (!raw.toLowerCase().includes("caa")) {
      continue;
    }
    const match = raw.match(/\(([a-z0-9.-]+\.[a-z]{2,})\)/i);
    if (match?.[1]) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

async function lookupCloudflareHostname(
  config: CloudflareHostnamesConfig,
  hostname: string,
  timeoutMs: number = CLOUDFLARE_TIMEOUT_MS,
): Promise<CloudflareApiHostnameRecord | null> {
  const url = `${CLOUDFLARE_API_BASE}/zones/${encodeURIComponent(
    config.zoneId,
  )}/custom_hostnames?hostname=${encodeURIComponent(hostname)}`;

  const res = await fetch(url, {
    method: "GET",
    headers: buildAuthHeaders(config.apiToken),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Cloudflare lookup returned HTTP ${res.status}.`);
  }

  const body = (await res.json().catch(() => null)) as CloudflareApiResponse<
    CloudflareApiHostnameRecord[]
  > | null;
  if (!body || body.success === false) {
    const firstMsg = body?.errors?.[0]?.message;
    throw new Error(firstMsg || "Cloudflare hostname lookup failed.");
  }

  const list = Array.isArray(body.result) ? body.result : [];
  return (
    list.find(
      (item) =>
        typeof item?.hostname === "string" &&
        item.hostname.toLowerCase() === hostname.toLowerCase(),
    ) ?? null
  );
}

/**
 * Ensures a verified tenant domain is registered in Cloudflare for SaaS
 * so TLS certificates and edge routing provision automatically.
 */
export async function ensureCloudflareCustomHostname(
  hostname: string,
  env: Record<string, string | undefined> = process.env,
): Promise<CloudflareEnsureResult> {
  const config = resolveCloudflareHostnamesConfig(env);
  if (!config) {
    return {
      configured: false,
      cloudflareId: null,
      status: null,
      sslStatus: null,
      certificateAuthority: null,
      validationErrors: [],
    };
  }

  const normalized = hostname.trim().toLowerCase();
  const existing = await lookupCloudflareHostname(config, normalized);
  if (existing) {
    const summary = extractRecordSummary(existing);
    return {
      configured: true,
      created: false,
      ...summary,
    };
  }

  const url = `${CLOUDFLARE_API_BASE}/zones/${encodeURIComponent(
    config.zoneId,
  )}/custom_hostnames`;

  const res = await fetch(url, {
    method: "POST",
    headers: buildAuthHeaders(config.apiToken),
    body: JSON.stringify({
      hostname: normalized,
      ssl: {
        method: "http",
        type: "dv",
        settings: {
          min_tls_version: "1.2",
        },
      },
    }),
    signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
    cache: "no-store",
  });

  const body = (await res
    .json()
    .catch(() => null)) as CloudflareApiResponse<CloudflareApiHostnameRecord> | null;

  if (!res.ok || !body || body.success === false) {
    const firstMsg = body?.errors?.[0]?.message;
    throw new Error(
      firstMsg ||
        `Unable to provision automatic HTTPS with Cloudflare (HTTP ${res.status}).`,
    );
  }

  const summary = extractRecordSummary(body.result);
  return {
    configured: true,
    created: true,
    ...summary,
  };
}

/**
 * Best-effort live Cloudflare status lookup for an already-verified domain.
 */
export async function getCloudflareCustomHostnameStatus(
  hostname: string,
  env: Record<string, string | undefined> = process.env,
): Promise<CloudflareHostnameStatus | null> {
  const config = resolveCloudflareHostnamesConfig(env);
  if (!config) {
    return null;
  }

  try {
    const record = await lookupCloudflareHostname(
      config,
      hostname.trim().toLowerCase(),
      CLOUDFLARE_STATUS_TIMEOUT_MS,
    );
    if (!record) {
      return null;
    }
    const { status, sslStatus, certificateAuthority, validationErrors } =
      extractRecordSummary(record);
    return { status, sslStatus, certificateAuthority, validationErrors };
  } catch {
    return null;
  }
}

/**
 * Validates the shared edge secret set by the Cloudflare for SaaS Worker and
 * returns the original customer custom hostname when authenticated.
 */
const TRUSTED_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function resolveTrustedSaasForwardedHost(
  headers: Pick<Headers, "get">,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const expected = env.CLOUDFLARE_SAAS_EDGE_SECRET?.trim() ?? "";
  if (expected.length < 16) {
    return null;
  }
  const provided = headers.get(SAAS_EDGE_SECRET_HEADER)?.trim() ?? "";
  if (!provided) {
    return null;
  }
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    return null;
  }
  const forwardedHost = headers.get(SAAS_FORWARDED_HOST_HEADER)?.trim().toLowerCase() ?? "";
  if (!forwardedHost || forwardedHost.length > 253 || !TRUSTED_HOSTNAME_RE.test(forwardedHost)) {
    return null;
  }
  return forwardedHost;
}

/**
 * Best-effort cleanup of a Cloudflare custom hostname when removed from Gateward.
 * Never throws so local DB removal always completes cleanly.
 */
export async function deleteCloudflareCustomHostname(
  hostname: string,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const config = resolveCloudflareHostnamesConfig(env);
  if (!config) {
    return;
  }

  try {
    const existing = await lookupCloudflareHostname(
      config,
      hostname.trim().toLowerCase(),
    );
    const id = typeof existing?.id === "string" ? existing.id : null;
    if (!id) {
      return;
    }

    await fetch(
      `${CLOUDFLARE_API_BASE}/zones/${encodeURIComponent(
        config.zoneId,
      )}/custom_hostnames/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: buildAuthHeaders(config.apiToken),
        signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
        cache: "no-store",
      },
    );
  } catch {
    // Best-effort cleanup only.
  }
}
