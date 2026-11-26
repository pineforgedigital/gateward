import { z } from "zod";
import {
  type ChecklistSlotDefinition,
  checklistSlotsArraySchema,
  type DropboxIntakeField,
  dropboxIntakeSchema,
} from "@/lib/dropboxes/validation";
import type { EffectiveOrgPolicy } from "@/lib/orgs/policies";
import {
  DEFAULT_TTL_SECONDS,
  MAX_DOWNLOADS_CAP,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
} from "@/lib/transfers/validation";

export const TEMPLATE_TARGET_KINDS = ["dropbox", "room", "transfer"] as const;
export type TemplateTargetKind = (typeof TEMPLATE_TARGET_KINDS)[number];

export const TEMPLATE_CATEGORIES = [
  "general",
  "tax",
  "legal",
  "vendor",
  "hr",
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export const templateIdSchema = z.string().uuid("Invalid template identifier.");

export const createTemplateSchema = z
  .object({
    organization_id: z.string().uuid().nullable().optional(),
    name: z
      .string()
      .trim()
      .min(2, "Template name must be at least 2 characters.")
      .max(80, "Template name must be 80 characters or fewer."),
    category: z.enum(TEMPLATE_CATEGORIES).default("general"),
    target_kind: z.enum(TEMPLATE_TARGET_KINDS),
    default_ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_TTL_SECONDS),
    require_pin: z.boolean().default(false),
    burn_after_view: z.boolean().default(false),
    require_attestation: z.boolean().default(false),
    required_attestation_count: z.number().int().min(1).max(5).default(1),
    watermark_preview: z.boolean().default(false),
    max_downloads: z
      .number()
      .int()
      .min(1)
      .max(MAX_DOWNLOADS_CAP)
      .nullable()
      .optional(),
    max_submissions: z
      .number()
      .int()
      .min(1)
      .max(100)
      .nullable()
      .optional(),
    quorum_threshold: z
      .number()
      .int()
      .min(2)
      .max(10)
      .nullable()
      .optional(),
    intake_schema: dropboxIntakeSchema.nullable().optional(),
    checklist_slots: checklistSlotsArraySchema.nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.burn_after_view && data.max_downloads && data.max_downloads > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["max_downloads"],
        message:
          "Burn After Viewing templates cannot specify max_downloads > 1.",
      });
    }
    if (
      data.target_kind === "transfer" &&
      data.require_attestation &&
      data.required_attestation_count > 1
    ) {
      if (data.burn_after_view || data.max_downloads === 1) {
        ctx.addIssue({
          code: "custom",
          path: ["burn_after_view"],
          message:
            "Multi-party attestation templates cannot enable Burn After View.",
        });
      }
      if (
        data.max_downloads !== undefined &&
        data.max_downloads !== null &&
        data.max_downloads < data.required_attestation_count
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["max_downloads"],
          message: `Template max_downloads must be at least ${data.required_attestation_count} for multi-party attestation.`,
        });
      }
    }
    if (
      data.quorum_threshold !== undefined &&
      data.quorum_threshold !== null
    ) {
      if (data.target_kind !== "dropbox" || !data.organization_id) {
        ctx.addIssue({
          code: "custom",
          path: ["quorum_threshold"],
          message:
            "quorum_threshold is only supported on organization Dropbox templates.",
        });
      }
    }
    if (
      data.intake_schema &&
      data.intake_schema.length > 0 &&
      data.target_kind !== "dropbox"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["intake_schema"],
        message: "Structured intake prompts apply only to Dropbox templates.",
      });
    }
    if (
      data.checklist_slots &&
      data.checklist_slots.length > 0 &&
      data.target_kind !== "dropbox"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["checklist_slots"],
        message: "Checklist document slots apply only to Dropbox templates.",
      });
    }
  });

export const updateTemplateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Template name must be at least 2 characters.")
      .max(80, "Template name must be 80 characters or fewer.")
      .optional(),
    category: z.enum(TEMPLATE_CATEGORIES).optional(),
    default_ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .optional(),
    require_pin: z.boolean().optional(),
    burn_after_view: z.boolean().optional(),
    require_attestation: z.boolean().optional(),
    required_attestation_count: z.number().int().min(1).max(5).optional(),
    watermark_preview: z.boolean().optional(),
    max_downloads: z
      .number()
      .int()
      .min(1)
      .max(MAX_DOWNLOADS_CAP)
      .nullable()
      .optional(),
    max_submissions: z
      .number()
      .int()
      .min(1)
      .max(100)
      .nullable()
      .optional(),
    quorum_threshold: z
      .number()
      .int()
      .min(2)
      .max(10)
      .nullable()
      .optional(),
    intake_schema: dropboxIntakeSchema.nullable().optional(),
    checklist_slots: checklistSlotsArraySchema.nullable().optional(),
  })
  .refine(
    (d) => Object.keys(d).length > 0,
    "Provide at least one template field to update.",
  );

export interface RequestTemplateItem {
  readonly id: string;
  readonly creator_user_id: string;
  readonly organization_id: string | null;
  readonly organization_name: string | null;
  readonly name: string;
  readonly category: TemplateCategory;
  readonly target_kind: TemplateTargetKind;
  readonly default_ttl_seconds: number;
  readonly require_pin: boolean;
  readonly burn_after_view: boolean;
  readonly require_attestation: boolean;
  readonly required_attestation_count?: number;
  readonly watermark_preview?: boolean;
  readonly max_downloads: number | null;
  readonly max_submissions: number | null;
  readonly quorum_threshold: number | null;
  readonly intake_schema: DropboxIntakeField[] | null;
  readonly checklist_slots?: ChecklistSlotDefinition[] | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface ClampedTemplateDefaults {
  readonly ttlSeconds: number;
  readonly requirePin: boolean;
  readonly burnAfterView: boolean;
  readonly requireAttestation: boolean;
  readonly requiredAttestationCount: number;
  readonly watermarkPreview: boolean;
  readonly maxDownloads: number | null;
  readonly maxSubmissions: number | null;
  readonly quorumThreshold: number | null;
  readonly intakeSchema: DropboxIntakeField[];
  readonly checklistSlots: ChecklistSlotDefinition[];
  readonly clampedByPolicy: boolean;
}

/**
 * Clamps saved template defaults against any active Organization Security Policy
 * so reusable templates never override stricter org guardrails.
 */
export function clampTemplateDefaultsWithPolicy(
  template: Pick<
    RequestTemplateItem,
    | "default_ttl_seconds"
    | "require_pin"
    | "burn_after_view"
    | "require_attestation"
    | "required_attestation_count"
    | "watermark_preview"
    | "max_downloads"
    | "max_submissions"
    | "quorum_threshold"
    | "intake_schema"
    | "checklist_slots"
  >,
  policy: EffectiveOrgPolicy | null,
): ClampedTemplateDefaults {
  let ttlSeconds = template.default_ttl_seconds;
  let requirePin = template.require_pin;
  let burnAfterView = template.burn_after_view;
  let requiredAttestationCount = template.require_attestation
    ? Math.max(1, Math.min(5, template.required_attestation_count ?? 1))
    : 1;
  let watermarkPreview = Boolean(template.watermark_preview);
  let maxDownloads = template.max_downloads;
  let clampedByPolicy = false;

  if (policy) {
    if (policy.requirePin && !requirePin) {
      requirePin = true;
      clampedByPolicy = true;
    }
    if (policy.forceBurnAfterView && !burnAfterView) {
      burnAfterView = true;
      maxDownloads = 1;
      if (requiredAttestationCount > 1) {
        requiredAttestationCount = 1;
      }
      clampedByPolicy = true;
    }
    if (policy.enforceWatermarkPreview && !watermarkPreview) {
      watermarkPreview = true;
      clampedByPolicy = true;
    }
    if (
      policy.maxTtlSeconds !== null &&
      ttlSeconds > policy.maxTtlSeconds
    ) {
      ttlSeconds = Math.max(MIN_TTL_SECONDS, policy.maxTtlSeconds);
      clampedByPolicy = true;
    }
  }

  return {
    ttlSeconds,
    requirePin,
    burnAfterView,
    requireAttestation: template.require_attestation,
    requiredAttestationCount,
    watermarkPreview,
    maxDownloads,
    maxSubmissions: template.max_submissions,
    quorumThreshold: template.quorum_threshold,
    intakeSchema: template.intake_schema ?? [],
    checklistSlots: template.checklist_slots ?? [],
    clampedByPolicy,
  };
}
