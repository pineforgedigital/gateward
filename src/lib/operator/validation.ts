import { z } from "zod";
import { stripFragmentKeysFromText } from "@/lib/abuse/validation";
import { authVerifierSchema, emailSchema } from "@/lib/auth/validation";
import { GOVERNANCE_EVENT_TYPES } from "@/lib/audit/governance";
import { PLAN_TIERS } from "@/lib/entitlements/plans";
import { SUPPORTED_JOB_TYPES } from "@/lib/jobs/handlers";
import { BLOCKLIST_KINDS, normalizeEmailDomain } from "@/lib/operator/blocklist";
import {
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_LEVELS,
  MAINTENANCE_SCOPES,
  sanitizeAnnouncementCtaHref,
  SIGNUP_AUTO_CODE_AUDIENCES,
} from "@/lib/operator/settings";

const MAX_SCHEDULE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const optionalNullableIsoTimestampSchema = z
  .string()
  .nullable()
  .optional()
  .transform((val, ctx) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    if (trimmed.length === 0) return null;
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Timestamp must be a valid ISO-8601 date.",
      });
      return z.NEVER;
    }
    return new Date(ms).toISOString();
  });

function optionalSanitizedTextSchema(label: string, maxLength: number) {
  return z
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
      (val) => val === undefined || val === null || val.length <= maxLength,
      `${label} must be ${maxLength} characters or fewer.`,
    );
}

const optionalAnnouncementCtaHrefSchema = z
  .string()
  .nullable()
  .optional()
  .transform((val, ctx) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    if (trimmed.length === 0) return null;
    const sanitized = sanitizeAnnouncementCtaHref(trimmed);
    if (!sanitized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Announcement CTA link must be a relative path starting with / or an https:// URL.",
      });
      return z.NEVER;
    }
    return sanitized;
  });

export const operatorUuidSchema = z
  .string()
  .uuid("User identifier must be a valid UUID.");

export const updateSystemSettingsSchema = z
  .object({
    maintenance_mode: z.boolean().optional(),
    maintenance_scope: z.enum(MAINTENANCE_SCOPES).optional(),
    maintenance_message: optionalSanitizedTextSchema("Maintenance message", 500),
    countdown_seconds: z.coerce
      .number()
      .int("Countdown duration must be a whole number of seconds.")
      .min(0, "Countdown cannot be negative.")
      .max(300, "Countdown cannot exceed 300 seconds.")
      .optional(),
    maintenance_starts_at: z
      .string()
      .nullable()
      .optional()
      .transform((val, ctx) => {
        if (val === undefined) return undefined;
        if (val === null) return null;
        const trimmed = val.trim();
        if (trimmed.length === 0) return null;
        const ms = Date.parse(trimmed);
        if (!Number.isFinite(ms)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Maintenance start time must be a valid ISO-8601 date.",
          });
          return z.NEVER;
        }
        if (ms - Date.now() > MAX_SCHEDULE_WINDOW_MS) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              "Maintenance start time cannot be scheduled more than 14 days ahead.",
          });
          return z.NEVER;
        }
        return new Date(ms).toISOString();
      }),
    maintenance_ends_at: z
      .string()
      .nullable()
      .optional()
      .transform((val, ctx) => {
        if (val === undefined) return undefined;
        if (val === null) return null;
        const trimmed = val.trim();
        if (trimmed.length === 0) return null;
        const ms = Date.parse(trimmed);
        if (!Number.isFinite(ms)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Maintenance end time must be a valid ISO-8601 date.",
          });
          return z.NEVER;
        }
        if (ms - Date.now() > MAX_SCHEDULE_WINDOW_MS) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message:
              "Maintenance end time cannot be scheduled more than 14 days ahead.",
          });
          return z.NEVER;
        }
        return new Date(ms).toISOString();
      }),
    maintenance_auto_end: z.boolean().optional(),
    maintenance_warning_seconds: z.coerce
      .number()
      .int("Warning window must be a whole number of seconds.")
      .min(0, "Warning window cannot be negative.")
      .max(3600, "Warning window cannot exceed 3600 seconds.")
      .optional(),
    maintenance_revoke_sessions: z.boolean().optional(),
    signups_paused: z.boolean().optional(),
    guest_uploads_paused: z.boolean().optional(),
    workspace_writes_paused: z.boolean().optional(),
    api_keys_paused: z.boolean().optional(),
    non_critical_emails_paused: z.boolean().optional(),
    pow_strict_mode: z.boolean().optional(),
    show_public_pricing: z.boolean().optional(),
    show_billing_interval_toggle: z.boolean().optional(),
    beta_feedback_enabled: z.boolean().optional(),
    access_codes_enabled: z.boolean().optional(),
    early_access_requests_enabled: z.boolean().optional(),
    signup_auto_code_enabled: z.boolean().optional(),
    signup_auto_code_tier: z.enum(["pro", "team"]).optional(),
    signup_auto_code_duration_days: z.coerce
      .number()
      .int("Trial duration must be a whole number of days.")
      .min(1, "Trial duration must be at least 1 day.")
      .max(365, "Trial duration cannot exceed 365 days.")
      .optional(),
    signup_auto_code_prefix: z
      .string()
      .trim()
      .transform((val) =>
        val
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .slice(0, 8),
      )
      .refine(
        (val) => val.length >= 1,
        "Code prefix must include at least 1 letter or number.",
      )
      .optional(),
    signup_auto_code_audience: z.enum(SIGNUP_AUTO_CODE_AUDIENCES).optional(),
    signup_auto_code_allowed_domains: z
      .array(
        z
          .string()
          .trim()
          .transform((val) => val.toLowerCase().replace(/^@+/, ""))
          .refine(
            (val) =>
              /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
                val,
              ),
            "Each allowed domain must be a valid domain (e.g. firm.com).",
          ),
      )
      .max(100, "Allowed domains list is capped at 100 entries.")
      .transform((list) => Array.from(new Set(list)))
      .optional(),
    signup_auto_code_claim_window_days: z
      .union([
        z.coerce
          .number()
          .int("Claim window must be a whole number of days.")
          .min(1, "Claim window must be at least 1 day.")
          .max(365, "Claim window cannot exceed 365 days."),
        z.null(),
      ])
      .optional(),
    signup_auto_code_max_issued: z
      .union([
        z.coerce
          .number()
          .int("Max issued cap must be a whole number.")
          .min(1, "Max issued cap must be at least 1.")
          .max(100_000, "Max issued cap cannot exceed 100,000."),
        z.null(),
      ])
      .optional(),
    signup_auto_code_skip_org_invites: z.boolean().optional(),
    announcement_banner: optionalSanitizedTextSchema("Announcement banner", 500),
    announcement_level: z.enum(ANNOUNCEMENT_LEVELS).optional(),
    announcement_audience: z.enum(ANNOUNCEMENT_AUDIENCES).optional(),
    announcement_cta_label: optionalSanitizedTextSchema(
      "Announcement CTA label",
      60,
    ),
    announcement_cta_href: optionalAnnouncementCtaHrefSchema,
    announcement_expires_at: optionalNullableIsoTimestampSchema,
  })
  .superRefine((data, ctx) => {
    if (!Object.values(data).some((v) => v !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one system setting field to update.",
      });
    }
    if (data.maintenance_starts_at && data.maintenance_ends_at) {
      if (
        Date.parse(data.maintenance_ends_at) <=
        Date.parse(data.maintenance_starts_at)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["maintenance_ends_at"],
          message: "Maintenance end time must be after the start time.",
        });
      }
    }
  });

export const OPERATOR_USER_TAGS = [
  "all",
  "beta",
  "feedback",
  "beta_feedback",
  "override",
  "mfa",
  "active_senders",
] as const;
export type OperatorUserTagFilter = (typeof OPERATOR_USER_TAGS)[number];

export const OPERATOR_USER_SORTS = [
  "newest",
  "oldest",
  "most_feedback",
  "most_transfers",
  "most_storage",
] as const;
export type OperatorUserSort = (typeof OPERATOR_USER_SORTS)[number];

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
  tag: z.enum(OPERATOR_USER_TAGS).optional().default("all"),
  sort: z.enum(OPERATOR_USER_SORTS).optional().default("newest"),
  exclude_operators: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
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

export const OPERATOR_RESOURCE_KINDS = ["transfer", "dropbox", "room"] as const;
export type OperatorResourceKind = (typeof OPERATOR_RESOURCE_KINDS)[number];

export const OPERATOR_RESOURCE_STATUSES = [
  "all",
  "active",
  "pending",
  "expired",
  "burned",
  "closed",
] as const;
export type OperatorResourceStatusFilter =
  (typeof OPERATOR_RESOURCE_STATUSES)[number];

function sanitizedOperatorReasonSchema(label: string) {
  return z
    .string()
    .transform((val) => stripFragmentKeysFromText(val).sanitized)
    .refine(
      (val) => val.length >= 3,
      `Please enter a ${label} (at least 3 characters).`,
    )
    .refine(
      (val) => val.length <= 300,
      `Reason must be 300 characters or fewer.`,
    );
}

export const operatorResourcesQuerySchema = z.object({
  kind: z.enum(OPERATOR_RESOURCE_KINDS).optional().default("transfer"),
  status: z.enum(OPERATOR_RESOURCE_STATUSES).optional().default("all"),
  q: z.string().trim().max(120).optional().default(""),
  unpurged_only: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});

export const operatorBulkTakedownSchema = z.object({
  target_kind: z.enum(OPERATOR_RESOURCE_KINDS),
  target_ids: z
    .array(z.string().uuid("Each target ID must be a valid UUID."))
    .min(1, "Select at least one resource.")
    .max(50, "Bulk takedown is limited to 50 resources per request.")
    .transform((ids) => Array.from(new Set(ids))),
  reason: sanitizedOperatorReasonSchema("bulk takedown reason"),
});

export const operatorResourceExpirySchema = z
  .object({
    target_kind: z.enum(OPERATOR_RESOURCE_KINDS),
    target_id: z.string().uuid("Target identifier must be a valid UUID."),
    action: z.enum(["expire_now", "extend"]),
    extend_hours: z.coerce
      .number()
      .int("Extension hours must be a whole number.")
      .min(1, "Extension must be at least 1 hour.")
      .max(720, "Extension cannot exceed 720 hours (30 days).")
      .optional(),
    reason: sanitizedOperatorReasonSchema("reason"),
  })
  .refine(
    (data) => data.action !== "extend" || data.extend_hours !== undefined,
    {
      message: "Specify extend_hours (1–720) when extending expiration.",
      path: ["extend_hours"],
    },
  );

export const OPERATOR_JOB_STATUSES = [
  "all",
  "dead_letter",
  "failed",
  "pending",
  "running",
  "completed",
] as const;
export type OperatorJobStatusFilter = (typeof OPERATOR_JOB_STATUSES)[number];

export const operatorQueuesQuerySchema = z.object({
  status: z.enum(OPERATOR_JOB_STATUSES).optional().default("all"),
  job_type: z
    .string()
    .trim()
    .max(64)
    .optional()
    .default("")
    .refine(
      (val) =>
        val === "" ||
        val === "all" ||
        (SUPPORTED_JOB_TYPES as readonly string[]).includes(val),
      "Invalid background job type filter.",
    ),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});

export const operatorRetryDeadLetterSchema = z.object({
  job_type: z
    .enum(SUPPORTED_JOB_TYPES)
    .optional(),
});

export const operatorOrgsQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});

export const operatorOrgPortalSchema = z.object({
  portal_enabled: z.boolean(),
  reason: sanitizedOperatorReasonSchema("reason"),
});

export const operatorStepUpVerifySchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("password"),
    passwordVerifier: authVerifierSchema,
  }),
  z.object({
    mode: z.literal("passkey"),
    challenge_id: z.string().uuid("Invalid WebAuthn challenge identifier."),
    response: z.unknown(),
  }),
]);

export const operatorBlocklistQuerySchema = z.object({
  include_revoked: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),
  kind: z.enum(["all", ...BLOCKLIST_KINDS]).optional().default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});

const EMAIL_DOMAIN_REGEX =
  /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const optionalExpiresHoursSchema = z
  .union([z.coerce.number().int().min(1).max(8760), z.null(), z.undefined()])
  .optional()
  .transform((val) => (typeof val === "number" ? val : null));

export const operatorAddBlocklistSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("email_domain"),
    domain: z
      .string()
      .transform(normalizeEmailDomain)
      .refine(
        (val) => EMAIL_DOMAIN_REGEX.test(val),
        "Enter a valid domain name (e.g. tempmail.example).",
      ),
    reason: sanitizedOperatorReasonSchema("blocklist reason"),
    expires_hours: optionalExpiresHoursSchema,
  }),
  z.object({
    kind: z.literal("ip_raw"),
    ip: z
      .string()
      .trim()
      .min(3, "Enter a valid IPv4 or IPv6 address.")
      .max(64, "IP address is too long."),
    reason: sanitizedOperatorReasonSchema("blocklist reason"),
    expires_hours: optionalExpiresHoursSchema,
  }),
  z.object({
    kind: z.literal("abuse_report_ip"),
    report_id: z.string().uuid("Abuse report ID must be a valid UUID."),
    reason: sanitizedOperatorReasonSchema("blocklist reason"),
    expires_hours: optionalExpiresHoursSchema,
  }),
]);

export const operatorAuditExportQuerySchema = z.object({
  format: z.enum(["json", "csv"]).optional().default("json"),
  event_type: z
    .string()
    .trim()
    .optional()
    .default("all")
    .refine(
      (val) => val === "all" || val === "" || OPERATOR_AUDIT_EVENT_SET.has(val),
      "Invalid operator audit event filter.",
    ),
  limit: z.coerce.number().int().min(1).max(5000).optional().default(1000),
});

export const operatorRevokeAllSessionsSchema = z.object({
  reason: sanitizedOperatorReasonSchema("session revocation reason"),
});

export const operatorUnlockSchema = operatorStepUpVerifySchema;

export const operatorSandboxUpsertSchema = z.object({
  maintenance_mode: z.boolean().optional(),
  maintenance_scope: z.enum(MAINTENANCE_SCOPES).optional(),
  maintenance_message: optionalSanitizedTextSchema("Maintenance message", 500),
  maintenance_countdown_seconds: z.coerce
    .number()
    .int("Countdown must be whole seconds.")
    .min(0, "Countdown cannot be negative.")
    .max(300, "Countdown cannot exceed 300 seconds.")
    .optional(),
  maintenance_ends_at: optionalNullableIsoTimestampSchema,
  maintenance_auto_end: z.boolean().optional(),
  maintenance_warning_seconds: z.coerce
    .number()
    .int("Warning window must be whole seconds.")
    .min(0, "Warning window cannot be negative.")
    .max(3600, "Warning window cannot exceed 3600 seconds.")
    .optional(),
  signups_paused: z.boolean().optional(),
  guest_uploads_paused: z.boolean().optional(),
  workspace_writes_paused: z.boolean().optional(),
  api_keys_paused: z.boolean().optional(),
  non_critical_emails_paused: z.boolean().optional(),
  pow_strict_mode: z.boolean().optional(),
  show_public_pricing: z.boolean().optional(),
  show_billing_interval_toggle: z.boolean().optional(),
  beta_feedback_enabled: z.boolean().optional(),
  access_codes_enabled: z.boolean().optional(),
  early_access_requests_enabled: z.boolean().optional(),
  announcement_banner: optionalSanitizedTextSchema("Announcement banner", 500),
  announcement_level: z.enum(ANNOUNCEMENT_LEVELS).optional(),
  announcement_audience: z.enum(ANNOUNCEMENT_AUDIENCES).optional(),
  announcement_cta_label: optionalSanitizedTextSchema(
    "Announcement CTA label",
    60,
  ),
  announcement_cta_href: optionalAnnouncementCtaHrefSchema,
  announcement_expires_at: optionalNullableIsoTimestampSchema,
  preview_plan_tier: z.enum(PLAN_TIERS).nullable().optional(),
});

export const operatorSandboxPublishSchema = z.object({
  countdown_seconds: z.coerce
    .number()
    .int()
    .min(0)
    .max(300)
    .optional(),
  maintenance_revoke_sessions: z.boolean().optional(),
});

export const OPERATOR_ANNOUNCEMENT_CATEGORIES = [
  "announcement",
  "product_update",
  "maintenance",
  "security",
] as const;
export type OperatorAnnouncementCategory =
  (typeof OPERATOR_ANNOUNCEMENT_CATEGORIES)[number];

export const OPERATOR_EMAIL_AUDIENCES = [
  "all_active",
  "verified_only",
  "beta_users",
  "feedback_submitters",
  "selected",
] as const;
export type OperatorEmailAudience = (typeof OPERATOR_EMAIL_AUDIENCES)[number];

export const operatorEmailBroadcastSchema = z
  .object({
    audience: z.enum(OPERATOR_EMAIL_AUDIENCES),
    category: z.enum(OPERATOR_ANNOUNCEMENT_CATEGORIES).default("announcement"),
    subject: z
      .string()
      .trim()
      .min(1, "Subject is required.")
      .max(140, "Subject must be 140 characters or fewer."),
    heading: z
      .string()
      .trim()
      .max(160, "Heading must be 160 characters or fewer.")
      .nullable()
      .optional()
      .transform((val) => {
        if (val === undefined || val === null) return null;
        return val.length > 0 ? val : null;
      }),
    body: z
      .string()
      .trim()
      .min(1, "Message body is required.")
      .max(6000, "Message body must be 6000 characters or fewer."),
    cta_label: z
      .string()
      .trim()
      .max(60, "CTA label must be 60 characters or fewer.")
      .nullable()
      .optional()
      .transform((val) => {
        if (val === undefined || val === null) return null;
        return val.length > 0 ? val : null;
      }),
    cta_url: z
      .string()
      .trim()
      .max(500, "CTA URL must be 500 characters or fewer.")
      .nullable()
      .optional()
      .transform((val, ctx) => {
        if (val === undefined || val === null || val.length === 0) {
          return null;
        }
        try {
          const parsed = new URL(val);
          if (parsed.protocol !== "https:") {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "CTA URL must start with https://.",
            });
            return z.NEVER;
          }
          return parsed.toString();
        } catch {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "CTA URL must be a valid https:// URL.",
          });
          return z.NEVER;
        }
      }),
    test_only: z.boolean().optional().default(false),
    user_ids: z
      .array(z.string().uuid("Each selected user ID must be a valid UUID."))
      .max(200, "Selected recipients are capped at 200 per broadcast.")
      .optional()
      .default([])
      .transform((ids) => Array.from(new Set(ids))),
  })
  .superRefine((data, ctx) => {
    if (!data.test_only && data.audience === "selected" && data.user_ids.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Select at least one recipient user for a targeted broadcast.",
        path: ["user_ids"],
      });
    }
    const hasLabel = Boolean(data.cta_label);
    const hasUrl = Boolean(data.cta_url);
    if (hasLabel !== hasUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide both a CTA button label and destination URL, or leave both blank.",
        path: [hasLabel ? "cta_url" : "cta_label"],
      });
    }
  });

export type OperatorEmailBroadcastInput = z.infer<
  typeof operatorEmailBroadcastSchema
>;
