import { randomBytes } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { isIP } from "node:net";
import { query } from "@/lib/db";

const DOMAIN_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_REGEX = /^[a-z]{2,63}$/;
const RESERVED_LOCAL_SUFFIXES = [".local", ".internal", ".localhost", ".arpa"];

export const CUSTOM_ORG_ID_HEADER = "x-gateward-custom-org-id";
export const CUSTOM_HOSTNAME_HEADER = "x-gateward-custom-hostname";

export type TxtResolver = (hostname: string) => Promise<string[][]>;

/**
 * Normalizes a candidate hostname or `Host` header (strips port & trailing dot, lowercases).
 */
export function normalizeCustomHostname(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end !== -1) {
      return trimmed.slice(0, end + 1);
    }
  }
  const colonIdx = trimmed.indexOf(":");
  const withoutPort = colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed;
  return withoutPort.replace(/\.$/, "");
}

export function extractPrimaryAppHostname(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Checks whether the normalized Host matches the primary app host or loopback.
 */
export function isPrimaryAppHost(
  rawHost: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!rawHost) return true;
  const normalized = normalizeCustomHostname(rawHost);
  if (
    !normalized ||
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "[::1]"
  ) {
    return true;
  }
  const primary = extractPrimaryAppHostname(env);
  if (primary && normalized === primary) {
    return true;
  }
  return false;
}

/**
 * Validates an organization's custom dropbox hostname against RFC LDH rules and
 * blocks IPs, wildcards, reserved local TLDs, paths, ports, and the primary app host.
 */
export function validateCustomHostname(
  rawHostname: string,
  env: Record<string, string | undefined> = process.env,
): { ok: true; hostname: string } | { ok: false; error: string } {
  const trimmed = rawHostname.trim().toLowerCase();
  if (!trimmed) {
    return { ok: false, error: "Custom domain hostname is required." };
  }
  if (
    trimmed.includes("://") ||
    trimmed.includes("/") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("@") ||
    trimmed.includes("*") ||
    trimmed.includes(":")
  ) {
    return {
      ok: false,
      error:
        "Hostname must be a bare DNS domain without schemes, ports, wildcards, or paths.",
    };
  }

  const normalized = trimmed.replace(/\.$/, "");
  if (normalized.length > 253) {
    return { ok: false, error: "Hostname exceeds 253 characters." };
  }
  if (isIP(normalized) !== 0 || normalized === "localhost") {
    return {
      ok: false,
      error: "IP addresses and localhost cannot be used as custom domains.",
    };
  }
  if (RESERVED_LOCAL_SUFFIXES.some((suffix) => normalized.endsWith(suffix))) {
    return {
      ok: false,
      error: "Reserved internal/local domain suffixes are not permitted.",
    };
  }

  const primary = extractPrimaryAppHostname(env);
  if (primary && (normalized === primary || normalized.endsWith(`.${primary}`))) {
    return {
      ok: false,
      error: "Primary application domain cannot be registered as a tenant custom domain.",
    };
  }

  const labels = normalized.split(".");
  if (labels.length < 2) {
    return {
      ok: false,
      error: "Custom domain must include at least a domain name and TLD.",
    };
  }

  for (const label of labels) {
    if (!DOMAIN_LABEL_REGEX.test(label)) {
      return {
        ok: false,
        error: `Invalid DNS label '${label}' in custom domain.`,
      };
    }
  }

  const tld = labels[labels.length - 1]!;
  if (!TLD_REGEX.test(tld)) {
    return { ok: false, error: "Custom domain TLD must contain letters only." };
  }

  return { ok: true, hostname: normalized };
}

export function generateDomainVerificationToken(): string {
  return `gw-verify-${randomBytes(20).toString("hex")}`;
}

export function buildDomainVerificationTxtName(hostname: string): string {
  return `_gateward-verify.${hostname}`;
}

/**
 * Local dev/E2E verification override: permitted ONLY when BOTH
 * `ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE=true` AND `NEXT_PUBLIC_APP_URL` points to localhost.
 * Note: intentionally checks app URL rather than NODE_ENV so `next start` E2E parity holds
 * while real production deployments remain strictly fail-closed.
 */
export function isDevDomainVerifyOverrideAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE?.trim().toLowerCase() !== "true") {
    return false;
  }
  const primary = extractPrimaryAppHostname(env);
  return (
    primary === "localhost" ||
    primary === "127.0.0.1" ||
    primary === "::1" ||
    primary === "[::1]"
  );
}

/**
 * Verifies ownership of `hostname` by checking `_gateward-verify.<hostname>` TXT records.
 */
export async function verifyCustomDomainTxt(
  hostname: string,
  expectedToken: string,
  options?: {
    resolver?: TxtResolver;
    devOverrideTxt?: string | null;
    env?: Record<string, string | undefined>;
  },
): Promise<{ verified: boolean; reason: string | null }> {
  const env = options?.env ?? process.env;
  if (
    options?.devOverrideTxt &&
    isDevDomainVerifyOverrideAllowed(env) &&
    options.devOverrideTxt.trim() === expectedToken
  ) {
    return { verified: true, reason: null };
  }

  const txtName = buildDomainVerificationTxtName(hostname);
  const resolver = options?.resolver ?? resolveTxt;
  let records: string[][];
  try {
    records = await resolver(txtName);
  } catch {
    return {
      verified: false,
      reason: `No TXT record found at ${txtName}.`,
    };
  }

  for (const parts of records) {
    const joined = parts.join("").trim();
    if (joined === expectedToken) {
      return { verified: true, reason: null };
    }
  }

  return {
    verified: false,
    reason: `TXT record at ${txtName} does not match expected verification token.`,
  };
}

/**
 * Resolves a verified tenant organization ID for a non-primary `Host` header.
 * Short-circuits before touching Postgres for primary app hosts and fails open
 * (returns `null`) on unexpected DB errors so health/root routing stay resilient.
 */
export async function resolveVerifiedCustomDomainOrgId(
  rawHost: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): Promise<{ orgId: string; hostname: string } | null> {
  if (!rawHost || isPrimaryAppHost(rawHost, env)) {
    return null;
  }
  const hostname = normalizeCustomHostname(rawHost);
  if (!hostname) {
    return null;
  }

  try {
    const res = await query<{ organization_id: string }>(
      `SELECT organization_id
       FROM org_custom_domains
       WHERE hostname = $1
         AND status = 'verified'
       LIMIT 1`,
      [hostname],
    );
    const orgId = res.rows[0]?.organization_id;
    return orgId ? { orgId, hostname } : null;
  } catch {
    return null;
  }
}
