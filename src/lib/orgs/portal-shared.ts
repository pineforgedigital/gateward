import { z } from "zod";
import type { DropboxIntakeField } from "@/lib/dropboxes/validation";
import type { OrgRole } from "@/lib/orgs/validation";
import type { BrandingConfig } from "@/lib/settings/branding";

export const PORTAL_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

export const PORTAL_RESERVED_SLUGS = new Set([
  "_tenant",
  "tenant",
  "api",
  "app",
  "login",
  "signup",
  "recovery",
  "reset-password",
  "verify",
  "verify-email",
  "pricing",
  "security",
  "solutions",
  "legal",
  "d",
  "u",
  "r",
  "p",
  "admin",
  "www",
]);

export const MAX_PORTAL_HEADLINE_CHARS = 120;
export const MAX_PORTAL_DESCRIPTION_CHARS = 600;

export const portalSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    PORTAL_SLUG_REGEX,
    "Portal slug must be 3-48 lowercase letters, numbers, or hyphens.",
  )
  .refine(
    (v) => !PORTAL_RESERVED_SLUGS.has(v),
    "This portal slug is reserved by the platform.",
  );

export const updateOrgPortalSchema = z.object({
  portal_enabled: z.boolean().optional(),
  portal_slug: portalSlugSchema.nullable().optional(),
  portal_headline: z
    .string()
    .trim()
    .max(
      MAX_PORTAL_HEADLINE_CHARS,
      `Portal headline must be ${MAX_PORTAL_HEADLINE_CHARS} characters or fewer.`,
    )
    .refine(
      (v) => !/[\u0000-\u001F\u007F]/.test(v),
      "Portal headline contains invalid control characters.",
    )
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  portal_description: z
    .string()
    .trim()
    .max(
      MAX_PORTAL_DESCRIPTION_CHARS,
      `Portal welcome message must be ${MAX_PORTAL_DESCRIPTION_CHARS} characters or fewer.`,
    )
    .refine(
      (v) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v),
      "Portal welcome message contains invalid control characters.",
    )
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PORTAL_LAUNCH_PATH_REGEX = /^\/(d|r)\/([0-9a-fA-F-]{36})$/;

/**
 * Validates and normalizes user input from the Firm Portal's "Open a Transfer or Exchange Room"
 * launcher strictly into a same-origin relative `/d/<uuid>[#fragment]` or `/r/<uuid>[#fragment]` path.
 * Never accepts arbitrary hosts, protocol-relative URLs, or scripts (blocks open redirects).
 */
export function parsePortalLaunchTarget(
  rawInput: string,
  defaultKind: "transfer" | "room" = "transfer",
): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 1024) {
    return null;
  }
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return null;
  }

  // Case 1: bare UUID or UUID#key
  const hashIdx = trimmed.indexOf("#");
  const basePart = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx);
  const hashPart = hashIdx === -1 ? "" : trimmed.slice(hashIdx);
  if (UUID_REGEX.test(basePart)) {
    const prefix = defaultKind === "room" ? "/r/" : "/d/";
    return `${prefix}${basePart.toLowerCase()}${hashPart}`;
  }

  // Reject protocol-relative //host or scheme other than http(s)
  if (basePart.startsWith("//")) {
    return null;
  }

  // Case 2: relative /d/<uuid> or /r/<uuid> path
  if (basePart.startsWith("/")) {
    const match = PORTAL_LAUNCH_PATH_REGEX.exec(basePart);
    if (!match || !UUID_REGEX.test(match[2]!)) {
      return null;
    }
    return `/${match[1]!.toLowerCase()}/${match[2]!.toLowerCase()}${hashPart}`;
  }

  // Case 3: full http(s):// URL — strip origin completely and keep strictly /d|<r>/<uuid>#hash
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const match = PORTAL_LAUNCH_PATH_REGEX.exec(parsed.pathname);
    if (!match || !UUID_REGEX.test(match[2]!)) {
      return null;
    }
    return `/${match[1]!.toLowerCase()}/${match[2]!.toLowerCase()}${parsed.hash}`;
  } catch {
    return null;
  }
}

export interface PortalListedDropbox {
  readonly id: string;
  readonly title: string;
  readonly maxSizeBytes: number;
  readonly intakeCount: number;
  readonly expiresAt: string;
  readonly intakeSchema: readonly DropboxIntakeField[] | null;
}

export interface PortalMemberFingerprint {
  readonly role: OrgRole;
  readonly keyVersion: number;
  readonly fingerprintShort: string;
}

export interface PublicFirmPortalData {
  readonly orgId: string;
  readonly orgName: string;
  readonly portalEnabled: boolean;
  readonly portalSlug: string | null;
  readonly headline: string | null;
  readonly description: string | null;
  readonly branding: BrandingConfig;
  readonly verifiedHostname: string | null;
  readonly listedDropboxes: readonly PortalListedDropbox[];
  readonly memberFingerprints: readonly PortalMemberFingerprint[];
}

export function formatShortFingerprint(hexDigest: string): string {
  const upper = hexDigest.slice(0, 16).toUpperCase();
  return `${upper.slice(0, 4)}-${upper.slice(4, 8)}-${upper.slice(8, 12)}-${upper.slice(12, 16)}`;
}
