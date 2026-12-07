import { z } from "zod";
import type { PlanTier } from "@/lib/entitlements/plans";
import {
  BRAND_ACCENT_HEX_REGEX,
  MAX_ORG_NAME_LENGTH,
  validateBrandLogoDataUri,
} from "@/lib/settings/branding";

export const ORG_ROLES = ["owner", "admin", "member"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const ORG_MEMBER_STATUSES = ["pending", "active", "revoked"] as const;
export type OrgMemberStatus = (typeof ORG_MEMBER_STATUSES)[number];

export interface OrgMemberItem {
  id: string;
  userId: string;
  email: string;
  role: OrgRole;
  status: OrgMemberStatus;
  mfaCompliant?: boolean;
  createdAt: string;
  joinedAt: string | null;
}

export interface OrgPendingEmailInviteItem {
  id: string;
  email: string;
  role: "admin" | "member";
  status: "pending";
  expiresAt: string;
  createdAt: string;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  ownerPlanTier: PlanTier;
  extraSeats?: number;
  seatAllowance: number;
  usedSeats: number;
  activeMemberCount: number;
  activeTeamDropboxCount?: number;
  quorumDropboxMaxThreshold?: number | null;
  myRole: OrgRole;
  requireMemberMfa?: boolean;
  brandLogoUrl: string | null;
  brandAccentHex: string | null;
  portalEnabled: boolean;
  portalSlug: string | null;
  portalHeadline: string | null;
  portalDescription: string | null;
  createdAt: string;
  members: OrgMemberItem[];
  pendingEmailInvites?: OrgPendingEmailInviteItem[];
}

export interface PendingOrgInviteItem {
  memberId: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: OrgRole;
  invitedByEmail: string | null;
  createdAt: string;
}

export interface ActiveOrgOption {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  activeMemberCount: number;
  ownerPlanTier: PlanTier;
}

export const ORG_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

export function slugifyOrgName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (cleaned.length >= 3) {
    return cleaned;
  }
  return `${cleaned || "org"}-team`.slice(0, 40);
}

export const orgIdSchema = z.string().uuid("Invalid organization identifier.");

export const createOrgSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Organization name must be at least 2 characters.")
    .max(
      MAX_ORG_NAME_LENGTH,
      `Organization name must be ${MAX_ORG_NAME_LENGTH} characters or fewer.`,
    )
    .refine(
      (v) => !/[\u0000-\u001F\u007F]/.test(v),
      "Organization name contains invalid control characters.",
    ),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      ORG_SLUG_REGEX,
      "Slug must be 3-48 lowercase letters, numbers, or hyphens.",
    )
    .optional(),
});

export const inviteOrgMemberSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Valid teammate email address is required."),
  role: z.enum(["admin", "member"]).default("member"),
});

export const updateOrgMemberSchema = z
  .object({
    role: z.enum(ORG_ROLES).optional(),
    status: z.literal("revoked").optional(),
  })
  .refine(
    (v) => v.role !== undefined || v.status !== undefined,
    "Provide a new role or status update.",
  );

export const updateOrgBrandingSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Organization name must be at least 2 characters.")
      .max(
        MAX_ORG_NAME_LENGTH,
        `Organization name must be ${MAX_ORG_NAME_LENGTH} characters or fewer.`,
      )
      .refine(
        (v) => !/[\u0000-\u001F\u007F]/.test(v),
        "Organization name contains invalid control characters.",
      )
      .optional(),
    brand_accent_hex: z
      .string()
      .trim()
      .transform((v) => (v.length === 0 ? null : v))
      .nullable()
      .refine(
        (v) => v === null || BRAND_ACCENT_HEX_REGEX.test(v),
        "Accent color must use strict #RRGGBB hex format.",
      )
      .transform((v) => (v === null ? null : v.toUpperCase()))
      .optional(),
    brand_logo_url: z
      .string()
      .trim()
      .transform((v) => (v.length === 0 ? null : v))
      .nullable()
      .superRefine((v, ctx) => {
        if (v === null) return;
        const check = validateBrandLogoDataUri(v);
        if (!check.ok) {
          ctx.addIssue({
            code: "custom",
            message: check.error,
          });
        }
      })
      .optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.brand_accent_hex !== undefined ||
      v.brand_logo_url !== undefined,
    "Provide at least one organization branding field to update.",
  );
