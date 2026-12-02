import { z } from "zod";
import { stripFragmentKeysFromText } from "@/lib/abuse/validation";
import { emailSchema } from "@/lib/auth/validation";
import { GOVERNANCE_EVENT_TYPES } from "@/lib/audit/governance";
import { PLAN_TIERS } from "@/lib/entitlements/plans";
import { ANNOUNCEMENT_LEVELS } from "@/lib/operator/settings";

export const operatorUuidSchema = z
  .string()
  .uuid("User identifier must be a valid UUID.");

export const updateSystemSettingsSchema = z
  .object({
    maintenance_mode: z.boolean().optional(),
    maintenance_message: z
      .string()
      .nullable()
      .optional()
      .transform((val) => {
        if (val === undefined) return undefined;
        if (val === null) return null;
        const cleaned = stripFragmentKeysFromText(val).sanitized;
        return cleaned.length > 0 ? cleaned : null;
      })
      .refine(
        (val) => val === undefined || val === null || val.length <= 500,
        "Maintenance message must be 500 characters or fewer.",
      ),
    signups_paused: z.boolean().optional(),
    guest_uploads_paused: z.boolean().optional(),
    announcement_banner: z
      .string()
      .nullable()
      .optional()
      .transform((val) => {
        if (val === undefined) return undefined;
        if (val === null) return null;
        const cleaned = stripFragmentKeysFromText(val).sanitized;
        return cleaned.length > 0 ? cleaned : null;
      })
      .refine(
        (val) => val === undefined || val === null || val.length <= 500,
        "Announcement banner must be 500 characters or fewer.",
      ),
    announcement_level: z.enum(ANNOUNCEMENT_LEVELS).optional(),
  })
  .refine(
    (data) => Object.values(data).some((v) => v !== undefined),
    "Provide at least one system setting field to update.",
  );

export const operatorUsersQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(120)
    .optional()
    .default(""),
  plan: z.enum(["all", ...PLAN_TIERS]).optional().default("all"),
  status: z
    .enum(["all", "active", "suspended", "unverified"])
    .optional()
    .default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});

export const operatorPlanOverrideSchema = z.object({
  tier: z.enum(PLAN_TIERS).nullable(),
  expires_at: z
    .string()
    .nullable()
    .optional()
    .transform((val) => {
      if (val === undefined || val === null) return null;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    })
    .refine(
      (val) => val === null || Number.isFinite(Date.parse(val)),
      "Expiration timestamp must be a valid ISO-8601 date.",
    ),
  note: z
    .string()
    .nullable()
    .optional()
    .transform((val) => {
      if (val === undefined || val === null) return null;
      const cleaned = stripFragmentKeysFromText(val).sanitized;
      return cleaned.length > 0 ? cleaned : null;
    })
    .refine(
      (val) => val === null || val.length <= 300,
      "Override note must be 300 characters or fewer.",
    ),
});

export const operatorSuspendUserSchema = z.object({
  reason: z
    .string()
    .transform((val) => stripFragmentKeysFromText(val).sanitized)
    .refine(
      (val) => val.length >= 3,
      "Please enter a suspension reason (at least 3 characters).",
    )
    .refine(
      (val) => val.length <= 300,
      "Suspension reason must be 300 characters or fewer.",
    ),
});

export const operatorDeleteUserSchema = z.object({
  confirmEmail: emailSchema,
  reason: z
    .string()
    .transform((val) => stripFragmentKeysFromText(val).sanitized)
    .refine(
      (val) => val.length >= 3,
      "Please enter a deletion reason (at least 3 characters).",
    )
    .refine(
      (val) => val.length <= 300,
      "Deletion reason must be 300 characters or fewer.",
    ),
});

const OPERATOR_AUDIT_EVENT_SET = new Set<string>(
  GOVERNANCE_EVENT_TYPES.filter((t) => t.startsWith("operator.")),
);

export const operatorAuditQuerySchema = z.object({
  event_type: z
    .string()
    .trim()
    .optional()
    .default("all")
    .refine(
      (val) => val === "all" || val === "" || OPERATOR_AUDIT_EVENT_SET.has(val),
      "Invalid operator audit event filter.",
    ),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});
