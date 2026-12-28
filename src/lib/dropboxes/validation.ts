import { z } from "zod";
import {
  calculateChunkCount,
  decodeBase64Url,
  MAX_INTAKE_FIELDS,
  MAX_INTAKE_KEY_CHARS,
  MAX_INTAKE_LABEL_CHARS,
  WRAPPED_MTK_BYTES,
  WRAPPED_QUORUM_SHARE_BYTES,
  X25519_PUBLIC_KEY_BYTES,
} from "@/lib/crypto";
import type { OrgRole } from "@/lib/orgs/validation";
import { normalizeAcceptedExtensions } from "@/lib/dropboxes/format-hints";
import { validateRenamePattern } from "@/lib/dropboxes/rename-pattern";
import type { DropboxReminderScheduleSummary } from "@/lib/reminders/constants";
import {
  completeTransferSchema,
  DEFAULT_TTL_SECONDS,
  MAX_CHUNK_COUNT,
  MAX_TTL_SECONDS,
  MIN_TTL_SECONDS,
} from "@/lib/transfers/validation";

export const DEFAULT_DROPBOX_MAX_SIZE_BYTES = 536_870_912; // 512 MiB
export const MAX_DROPBOX_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB (hard schema ceiling)
export const DEFAULT_DROPBOX_TTL_SECONDS = 604_800; // 7 days (Free plan ceiling)
export const DEFAULT_DROPBOX_MAX_SUBMISSIONS = 10;
export const MAX_DROPBOX_SUBMISSIONS = 100;

export const MAX_CHECKLIST_SLOTS = 20;
export const MAX_CHECKLIST_SLOT_KEY_CHARS = 40;
export const MAX_CHECKLIST_SLOT_LABEL_CHARS = 80;
export const MAX_CHECKLIST_SLOT_DESC_CHARS = 200;
export const MAX_CHECKLIST_SLOT_INSTRUCTIONS_CHARS = 400;
export const MAX_REVIEW_NOTE_CHARS = 240;

export const CHECKLIST_SLOT_STATUSES = [
  "pending",
  "submitted",
  "approved",
  "replacement_requested",
] as const;
export type ChecklistSlotStatus = (typeof CHECKLIST_SLOT_STATUSES)[number];

export interface ChecklistSlotDefinition {
  slot_key: string;
  label: string;
  description?: string;
  instructions?: string;
  accepted_extensions?: string[];
  strict_extensions?: boolean;
  rename_pattern?: string;
  required: boolean;
}

export interface DropboxChecklistSlotPublic {
  id: string;
  slotKey: string;
  label: string;
  description: string | null;
  instructions?: string | null;
  acceptedExtensions?: string[];
  strictExtensions?: boolean;
  required: boolean;
  sortOrder: number;
  status: ChecklistSlotStatus;
  reviewNote: string | null;
}

export interface DropboxChecklistSlotOwner extends DropboxChecklistSlotPublic {
  renamePattern?: string | null;
  latestTransferId: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface DropboxIntakeField {
  key: string;
  label: string;
  kind: "text" | "textarea";
  required: boolean;
}

export const UNIFORM_DROPBOX_UNAVAILABLE_BODY = {
  error: "This dropbox is no longer accepting submissions.",
} as const;

export type LiveDropboxStatus = "active" | "paused" | "closed" | "expired";

export interface DropboxSummaryItem {
  id: string;
  title: string;
  matterId: string | null;
  organizationId: string | null;
  organizationName: string | null;
  memberRole: OrgRole | null;
  listedOnPortal: boolean;
  allowPartialSubmission?: boolean;
  renamePattern?: string | null;
  chaseEnabled?: boolean;
  chasePausedAt?: string | null;
  chaseCancelledAt?: string | null;
  reminderSchedules?: DropboxReminderScheduleSummary[];
  activeRecipientCount: number | null;
  quorumThreshold: number | null;
  maxSizeBytes: number;
  maxSubmissions: number;
  submissionCount: number;
  intakeSchema: DropboxIntakeField[] | null;
  checklistSlots?: DropboxChecklistSlotOwner[];
  status: string;
  liveStatus: LiveDropboxStatus;
  expiresAt: string;
  createdAt: string;
}

export interface InboundTransferSummaryItem {
  id: string;
  dropboxId: string | null;
  dropboxTitle: string | null;
  matterId?: string | null;
  dropboxRenamePattern?: string | null;
  checklistSlotId?: string | null;
  checklistSlotKey?: string | null;
  checklistSlotLabel?: string | null;
  checklistSlotRenamePattern?: string | null;
  checklistSlotStatus?: ChecklistSlotStatus | null;
  organizationId: string | null;
  organizationName: string | null;
  quorumThreshold: number | null;
  hasKeyEnvelope: boolean;
  canBurn: boolean;
  chunkCount: number;
  totalSizeBytes: number;
  downloadCount: number;
  status: string;
  liveStatus: "active" | "viewed" | "expired" | "burned" | "pending";
  expiresAt: string;
  storagePurgedAt: string | null;
  createdAt: string;
}

export function computeLiveDropboxStatus(
  input: { status: string; expiresAt: Date },
  now: Date = new Date(),
): LiveDropboxStatus {
  if (input.status === "closed") {
    return "closed";
  }
  if (
    input.status === "expired" ||
    input.expiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }
  if (input.status === "paused") {
    return "paused";
  }
  return "active";
}

export const updateDropboxStatusSchema = z.object({
  status: z.enum(["active", "paused"]),
});

export const cloneDropboxSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title cannot be empty.")
    .max(120, "Title must be 120 characters or fewer.")
    .optional(),
  ttl_seconds: z
    .number()
    .int()
    .min(3600, "Minimum expiration is 1 hour.")
    .max(2_592_000, "Maximum expiration is 30 days.")
    .optional(),
});

function exactBase64UrlBytesSchema(expectedBytes: number, label: string) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        return decodeBase64Url(value).byteLength === expectedBytes;
      } catch {
        return false;
      }
    }, `${label} must decode to exactly ${expectedBytes} bytes.`);
}

export const dropboxIntakeFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9_]{1,40}$/,
      `Field key must be 1-${MAX_INTAKE_KEY_CHARS} lowercase alphanumeric/underscore characters.`,
    ),
  label: z
    .string()
    .trim()
    .min(1, "Field prompt label is required.")
    .max(
      MAX_INTAKE_LABEL_CHARS,
      `Field prompt label must be ${MAX_INTAKE_LABEL_CHARS} characters or fewer.`,
    ),
  kind: z.enum(["text", "textarea"]).default("text"),
  required: z.boolean().default(false),
});

export const dropboxIntakeSchema = z
  .array(dropboxIntakeFieldSchema)
  .max(
    MAX_INTAKE_FIELDS,
    `At most ${MAX_INTAKE_FIELDS} intake prompts are allowed per dropbox.`,
  )
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < fields.length; i++) {
      const k = fields[i]!.key;
      if (seen.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "key"],
          message: `Duplicate intake field key: ${k}`,
        });
        return;
      }
      seen.add(k);
    }
  });

/**
 * Safely validates JSONB intake prompt definitions read from Postgres.
 */
export function parseStoredIntakeSchema(
  raw: unknown,
): DropboxIntakeField[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const parsed = dropboxIntakeSchema.safeParse(raw);
  if (!parsed.success || parsed.data.length === 0) {
    return null;
  }
  return parsed.data;
}

const NO_CONTROL_CHARS_REGEX = /^[^\u0000-\u001F\u007F]*$/;

export const checklistSlotDefinitionSchema = z.object({
  slot_key: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9_]{1,40}$/,
      `Slot key must be 1-${MAX_CHECKLIST_SLOT_KEY_CHARS} lowercase alphanumeric/underscore characters.`,
    ),
  label: z
    .string()
    .trim()
    .min(1, "Document slot label is required.")
    .max(
      MAX_CHECKLIST_SLOT_LABEL_CHARS,
      `Document slot label must be ${MAX_CHECKLIST_SLOT_LABEL_CHARS} characters or fewer.`,
    )
    .regex(
      NO_CONTROL_CHARS_REGEX,
      "Document slot label contains invalid control characters.",
    ),
  description: z
    .string()
    .trim()
    .max(
      MAX_CHECKLIST_SLOT_DESC_CHARS,
      `Document slot description must be ${MAX_CHECKLIST_SLOT_DESC_CHARS} characters or fewer.`,
    )
    .regex(
      NO_CONTROL_CHARS_REGEX,
      "Document slot description contains invalid control characters.",
    )
    .optional(),
  instructions: z
    .string()
    .trim()
    .max(
      MAX_CHECKLIST_SLOT_INSTRUCTIONS_CHARS,
      `Document slot instructions must be ${MAX_CHECKLIST_SLOT_INSTRUCTIONS_CHARS} characters or fewer.`,
    )
    .regex(
      NO_CONTROL_CHARS_REGEX,
      "Document slot instructions contain invalid control characters.",
    )
    .optional(),
  accepted_extensions: z
    .array(z.string().trim().max(16))
    .max(12, "At most 12 accepted extensions are allowed per slot.")
    .optional(),
  strict_extensions: z.boolean().optional(),
  rename_pattern: z
    .string()
    .trim()
    .max(80, "Rename pattern must be 80 characters or fewer.")
    .superRefine((value, ctx) => {
      const checked = validateRenamePattern(value);
      if (!checked.ok) {
        ctx.addIssue({
          code: "custom",
          message: checked.error,
        });
      }
    })
    .optional(),
  required: z.boolean().default(true),
});

export const checklistSlotsArraySchema = z
  .array(checklistSlotDefinitionSchema)
  .max(
    MAX_CHECKLIST_SLOTS,
    `At most ${MAX_CHECKLIST_SLOTS} checklist slots are allowed per dropbox.`,
  )
  .superRefine((slots, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < slots.length; i++) {
      const k = slots[i]!.slot_key;
      if (seen.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "slot_key"],
          message: `Duplicate checklist slot key: ${k}`,
        });
        return;
      }
      seen.add(k);
    }
  });

/**
 * Safely parses JSONB checklist slot definitions read from Postgres.
 */
export function parseStoredChecklistSlots(
  raw: unknown,
): ChecklistSlotDefinition[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const parsed = checklistSlotsArraySchema.safeParse(raw);
  if (!parsed.success || parsed.data.length === 0) {
    return null;
  }
  return parsed.data.map((slot) => {
    const normalizedExts = normalizeAcceptedExtensions(slot.accepted_extensions);
    const renameCheck = validateRenamePattern(slot.rename_pattern);
    return {
      slot_key: slot.slot_key,
      label: slot.label,
      ...(slot.description && slot.description.length > 0
        ? { description: slot.description }
        : {}),
      ...(slot.instructions && slot.instructions.length > 0
        ? { instructions: slot.instructions }
        : {}),
      ...(normalizedExts.length > 0
        ? { accepted_extensions: normalizedExts }
        : {}),
      ...(slot.strict_extensions ? { strict_extensions: true } : {}),
      ...(renameCheck.ok && renameCheck.pattern
        ? { rename_pattern: renameCheck.pattern }
        : {}),
      required: slot.required,
    };
  });
}

export const updateDropboxChaseSchema = z.object({
  action: z.enum(["pause", "resume", "cancel"]),
});

export const reviewChecklistSlotSchema = z.object({
  decision: z.enum(["approved", "replacement_requested"]),
  review_note: z
    .string()
    .trim()
    .max(
      MAX_REVIEW_NOTE_CHARS,
      `Review note must be ${MAX_REVIEW_NOTE_CHARS} characters or fewer.`,
    )
    .regex(
      NO_CONTROL_CHARS_REGEX,
      "Review note contains invalid control characters.",
    )
    .nullable()
    .optional(),
});

export const createDropboxSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title is required.")
      .max(120, "Title must be 120 characters or fewer."),
    organization_id: z.string().uuid().nullable().optional(),
    matter_id: z.string().uuid().nullable().optional(),
    batch_id: z.string().uuid().nullable().optional(),
    quorum_threshold: z.number().int().min(2).max(10).nullable().optional(),
    listed_on_portal: z.boolean().default(false),
    rename_pattern: z
      .string()
      .trim()
      .max(80, "Rename pattern must be 80 characters or fewer.")
      .superRefine((value, ctx) => {
        const checked = validateRenamePattern(value);
        if (!checked.ok) {
          ctx.addIssue({
            code: "custom",
            message: checked.error,
          });
        }
      })
      .nullable()
      .optional(),
    reminder_email: z.string().trim().max(320).nullable().optional(),
    reminder_offset_hours: z.number().int().nullable().optional(),
    reminder_offsets_hours: z
      .array(z.number().int())
      .max(3, "At most 3 reminder checkpoints are allowed.")
      .nullable()
      .optional(),
    max_size_bytes: z
      .number()
      .int()
      .min(1)
      .max(MAX_DROPBOX_SIZE_BYTES)
      .default(DEFAULT_DROPBOX_MAX_SIZE_BYTES),
    max_submissions: z
      .number()
      .int()
      .min(1)
      .max(MAX_DROPBOX_SUBMISSIONS)
      .default(DEFAULT_DROPBOX_MAX_SUBMISSIONS),
    ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_DROPBOX_TTL_SECONDS),
    intake_schema: dropboxIntakeSchema.nullable().optional(),
    checklist_slots: checklistSlotsArraySchema.nullable().optional(),
    allow_partial_submission: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    if (
      data.quorum_threshold !== undefined &&
      data.quorum_threshold !== null &&
      !data.organization_id
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["quorum_threshold"],
        message: "quorum_threshold requires a team organization_id.",
      });
    }
    if (data.listed_on_portal && !data.organization_id) {
      ctx.addIssue({
        code: "custom",
        path: ["listed_on_portal"],
        message: "Only organization dropboxes can be listed on the Firm Portal.",
      });
    }
    if (
      data.checklist_slots &&
      data.checklist_slots.length > data.max_submissions
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["max_submissions"],
        message: `max_submissions (${data.max_submissions}) must be at least the number of checklist slots (${data.checklist_slots.length}).`,
      });
    }
  });

export const dropboxInitSchema = z
  .object({
    chunk_count: z.number().int().min(1).max(MAX_CHUNK_COUNT),
    total_size_bytes: z.number().int().min(0).max(MAX_DROPBOX_SIZE_BYTES),
    ttl_seconds: z
      .number()
      .int()
      .min(MIN_TTL_SECONDS)
      .max(MAX_TTL_SECONDS)
      .default(DEFAULT_TTL_SECONDS),
    checklist_slot_id: z
      .string()
      .uuid("Invalid checklist slot identifier.")
      .nullable()
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (
      !Number.isSafeInteger(data.total_size_bytes) ||
      data.total_size_bytes < 0
    ) {
      return;
    }
    const expectedChunks = calculateChunkCount(data.total_size_bytes);
    if (data.chunk_count !== expectedChunks) {
      ctx.addIssue({
        code: "custom",
        path: ["chunk_count"],
        message: `chunk_count must equal ${expectedChunks} for ${data.total_size_bytes} bytes.`,
      });
    }
  });

function exactOneOfBase64UrlBytesSchema(
  allowedBytes: readonly number[],
  label: string,
) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, `${label} must be unpadded Base64URL.`)
    .refine((value) => {
      try {
        return allowedBytes.includes(decodeBase64Url(value).byteLength);
      } catch {
        return false;
      }
    }, `${label} must decode to ${allowedBytes.join(" or ")} bytes.`);
}

export const recipientEnvelopeSchema = z.object({
  user_id: z.string().uuid(),
  ephemeral_public_key: exactBase64UrlBytesSchema(
    X25519_PUBLIC_KEY_BYTES,
    "ephemeral_public_key",
  ),
  wrapped_mtk: exactOneOfBase64UrlBytesSchema(
    [WRAPPED_MTK_BYTES, WRAPPED_QUORUM_SHARE_BYTES],
    "wrapped_mtk",
  ),
  share_index: z.number().int().min(1).max(10).optional(),
  recipient_key_version: z.number().int().min(1).optional(),
});

export const dropboxCompleteSchema = z
  .object({
    transfer_uuid: z.string().uuid(),
    ephemeral_public_key: exactBase64UrlBytesSchema(
      X25519_PUBLIC_KEY_BYTES,
      "ephemeral_public_key",
    ).optional(),
    wrapped_mtk: exactBase64UrlBytesSchema(
      WRAPPED_MTK_BYTES,
      "wrapped_mtk",
    ).optional(),
    recipient_key_version: z.number().int().min(1).optional(),
    recipient_envelopes: z
      .array(recipientEnvelopeSchema)
      .min(1, "At least one recipient key envelope is required.")
      .max(50, "Too many recipient key envelopes.")
      .optional(),
    encrypted_metadata: completeTransferSchema.shape.encrypted_metadata,
  })
  .superRefine((data, ctx) => {
    const hasPersonal =
      data.ephemeral_public_key !== undefined || data.wrapped_mtk !== undefined;
    const hasFullPersonal =
      data.ephemeral_public_key !== undefined && data.wrapped_mtk !== undefined;
    const hasTeam = data.recipient_envelopes !== undefined;

    if (hasTeam && hasPersonal) {
      ctx.addIssue({
        code: "custom",
        path: ["recipient_envelopes"],
        message:
          "Cannot supply both personal wrapped_mtk and recipient_envelopes.",
      });
      return;
    }

    if (!hasTeam && !hasFullPersonal) {
      ctx.addIssue({
        code: "custom",
        path: ["ephemeral_public_key"],
        message:
          "Either personal (ephemeral_public_key + wrapped_mtk) or team recipient_envelopes is required.",
      });
      return;
    }

    if (data.recipient_envelopes) {
      const seen = new Set<string>();
      for (let i = 0; i < data.recipient_envelopes.length; i++) {
        const uid = data.recipient_envelopes[i]!.user_id;
        if (seen.has(uid)) {
          ctx.addIssue({
            code: "custom",
            path: ["recipient_envelopes", i, "user_id"],
            message: `Duplicate recipient user_id in envelopes: ${uid}`,
          });
          return;
        }
        seen.add(uid);
      }
    }
  });
