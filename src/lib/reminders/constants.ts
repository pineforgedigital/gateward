import { z } from "zod";

export const REMINDER_OFFSET_OPTIONS = [6, 24] as const;
export type ReminderOffsetHours = (typeof REMINDER_OFFSET_OPTIONS)[number];

export const CHASE_CHECKPOINT_OPTIONS = [48, 24, 4] as const;
export const ALL_DROPBOX_REMINDER_OFFSETS = [48, 24, 6, 4] as const;
export type DropboxReminderOffsetHours =
  (typeof ALL_DROPBOX_REMINDER_OFFSETS)[number];

/** Minimum 15-minute lead time before the first reminder checkpoint can fire. */
export const MIN_REMINDER_LEAD_SECONDS = 900;

export type DropboxReminderScheduleStatus =
  | "pending"
  | "sent"
  | "cancelled"
  | "suppressed";

export interface DropboxReminderScheduleSummary {
  readonly id: string;
  readonly offsetHours: number;
  readonly scheduledFor: string;
  readonly status: DropboxReminderScheduleStatus;
  readonly sentAt: string | null;
  readonly cancelledAt: string | null;
}

export const reminderOffsetHoursSchema = z
  .number()
  .int()
  .refine(
    (v): v is ReminderOffsetHours => v === 6 || v === 24,
    "Reminder offset must be 6 or 24 hours before expiry.",
  );

export const dropboxReminderOffsetHoursSchema = z
  .number()
  .int()
  .refine(
    (v): v is DropboxReminderOffsetHours =>
      v === 48 || v === 24 || v === 6 || v === 4,
    "Dropbox reminder offset must be 48, 24, 6, or 4 hours before expiry.",
  );

export const reminderEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Valid reminder recipient email address is required.")
  .max(320, "Reminder email must be 320 characters or fewer.")
  .refine(
    (v) => !/[\r\n\u0000-\u001F\u007F]/.test(v),
    "Reminder email contains invalid characters.",
  );

export type ValidatedReminderConfig =
  | {
      readonly ok: true;
      readonly enabled: false;
      readonly email: null;
      readonly offsetHours: null;
    }
  | {
      readonly ok: true;
      readonly enabled: true;
      readonly email: string;
      readonly offsetHours: ReminderOffsetHours;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

/**
 * Validates opt-in expiry reminder configuration against TTL lifetime
 * (requiring `ttlSeconds > offsetHours * 3600` so the reminder fires meaningfully before expiry).
 */
export function validateReminderConfig(params: {
  reminderEmail?: string | null;
  reminderOffsetHours?: number | null;
  ttlSeconds: number;
}): ValidatedReminderConfig {
  const rawEmail = params.reminderEmail?.trim() ?? "";
  const hasEmail = rawEmail.length > 0;
  const hasOffset =
    params.reminderOffsetHours !== undefined &&
    params.reminderOffsetHours !== null;

  if (!hasEmail && !hasOffset) {
    return { ok: true, enabled: false, email: null, offsetHours: null };
  }

  if (hasEmail !== hasOffset) {
    return {
      ok: false,
      error:
        "Provide both reminder_email and reminder_offset_hours (6 or 24) to schedule a reminder.",
    };
  }

  const emailParsed = reminderEmailSchema.safeParse(rawEmail);
  if (!emailParsed.success) {
    return {
      ok: false,
      error:
        emailParsed.error.issues[0]?.message ?? "Invalid reminder email address.",
    };
  }

  const offsetParsed = reminderOffsetHoursSchema.safeParse(
    params.reminderOffsetHours,
  );
  if (!offsetParsed.success) {
    return {
      ok: false,
      error:
        offsetParsed.error.issues[0]?.message ??
        "Reminder offset must be 6 or 24 hours.",
    };
  }

  const requiredMinTtl = offsetParsed.data * 3600;
  if (params.ttlSeconds <= requiredMinTtl) {
    return {
      ok: false,
      error: `Expiration lifetime must exceed ${offsetParsed.data} hours to enable a ${offsetParsed.data}h reminder.`,
    };
  }

  return {
    ok: true,
    enabled: true,
    email: emailParsed.data,
    offsetHours: offsetParsed.data,
  };
}

export type ValidatedDropboxChaseSchedule =
  | {
      readonly ok: true;
      readonly enabled: false;
      readonly email: null;
      readonly offsetsHours: [];
    }
  | {
      readonly ok: true;
      readonly enabled: true;
      readonly email: string;
      readonly offsetsHours: DropboxReminderOffsetHours[];
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

/**
 * Pure helper returning only checkpoint offsets that preserve at least 15 minutes
 * of lead time before firing (`ttlSeconds >= offsetHours * 3600 + 900`).
 */
export function filterValidChaseOffsetsForTtl<T extends number>(
  offsetsHours: readonly T[],
  ttlSeconds: number,
): T[] {
  return offsetsHours.filter(
    (offset) => ttlSeconds >= offset * 3600 + MIN_REMINDER_LEAD_SECONDS,
  );
}

/**
 * Validates multi-checkpoint escalating dropbox reminders ("Auto-Chase") or legacy single-offset reminders.
 * Guardrail 1: Rejects any checkpoint whose `scheduled_for` would be in the past or within 15 minutes
 * of dropbox creation (`ttlSeconds < offsetHours * 3600 + 900`).
 */
export function validateDropboxReminderSchedule(params: {
  reminderEmail?: string | null;
  reminderOffsetsHours?: readonly number[] | null;
  legacyOffsetHours?: number | null;
  ttlSeconds: number;
}): ValidatedDropboxChaseSchedule {
  const rawEmail = params.reminderEmail?.trim() ?? "";
  const hasEmail = rawEmail.length > 0;

  const rawOffsets =
    params.reminderOffsetsHours && params.reminderOffsetsHours.length > 0
      ? params.reminderOffsetsHours
      : params.legacyOffsetHours !== undefined &&
          params.legacyOffsetHours !== null
        ? [params.legacyOffsetHours]
        : [];

  if (!hasEmail && rawOffsets.length === 0) {
    return { ok: true, enabled: false, email: null, offsetsHours: [] };
  }

  if (hasEmail !== (rawOffsets.length > 0)) {
    return {
      ok: false,
      error:
        "Provide both reminder_email and at least one reminder checkpoint (48h, 24h, 6h, or 4h) to enable Auto-Chase.",
    };
  }

  const emailParsed = reminderEmailSchema.safeParse(rawEmail);
  if (!emailParsed.success) {
    return {
      ok: false,
      error:
        emailParsed.error.issues[0]?.message ?? "Invalid reminder email address.",
    };
  }

  const uniqueOffsets = new Set<DropboxReminderOffsetHours>();
  for (const rawOffset of rawOffsets) {
    const parsedOffset = dropboxReminderOffsetHoursSchema.safeParse(rawOffset);
    if (!parsedOffset.success) {
      return {
        ok: false,
        error:
          parsedOffset.error.issues[0]?.message ??
          "Reminder checkpoints must be 48, 24, 6, or 4 hours before expiry.",
      };
    }
    uniqueOffsets.add(parsedOffset.data);
  }

  const sortedOffsets = Array.from(uniqueOffsets).sort((a, b) => b - a);
  if (sortedOffsets.length > 3) {
    return {
      ok: false,
      error: "At most 3 escalating reminder checkpoints are allowed per dropbox.",
    };
  }

  for (const offset of sortedOffsets) {
    if (params.ttlSeconds < offset * 3600 + MIN_REMINDER_LEAD_SECONDS) {
      return {
        ok: false,
        error: `Expiration lifetime must leave at least 15 minutes before the ${offset}h reminder checkpoint.`,
      };
    }
  }

  return {
    ok: true,
    enabled: true,
    email: emailParsed.data,
    offsetsHours: sortedOffsets,
  };
}

export type ChecklistChaseDecision =
  | "send"
  | "suppress_fulfilled"
  | "skip_paused"
  | "cancel_inactive";

/**
 * Evaluates whether a scheduled dropbox Auto-Chase reminder should send, suppress on fulfillment,
 * skip while paused, or cancel because the dropbox is closed/expired/cancelled.
 */
export function evaluateChecklistChaseState(
  input: {
    readonly dropboxStatus: string;
    readonly expiresAt: Date;
    readonly reminderEmail: string | null;
    readonly chasePausedAt: Date | null;
    readonly chaseCancelledAt: Date | null;
    readonly hasChecklist: boolean;
    readonly remainingRequiredSlots: number;
    readonly submissionCount: number;
  },
  now: Date = new Date(),
): ChecklistChaseDecision {
  if (
    !input.reminderEmail ||
    input.chaseCancelledAt !== null ||
    (input.dropboxStatus !== "active" && input.dropboxStatus !== "paused") ||
    input.expiresAt.getTime() <= now.getTime()
  ) {
    return "cancel_inactive";
  }

  if (input.hasChecklist) {
    if (input.remainingRequiredSlots <= 0) {
      return "suppress_fulfilled";
    }
  } else if (input.submissionCount > 0) {
    return "suppress_fulfilled";
  }

  if (input.chasePausedAt !== null || input.dropboxStatus === "paused") {
    return "skip_paused";
  }

  return "send";
}

export function isTransferReminderEligible(
  row: {
    readonly status: string;
    readonly downloadCount: number;
    readonly expiresAt: Date;
    readonly reminderEmail: string | null;
    readonly reminderSentAt: Date | null;
  },
  now: Date = new Date(),
): boolean {
  return (
    Boolean(row.reminderEmail) &&
    row.reminderSentAt === null &&
    row.status === "active" &&
    row.downloadCount === 0 &&
    row.expiresAt.getTime() > now.getTime()
  );
}

export function isDropboxReminderEligible(
  row: {
    readonly status: string;
    readonly submissionCount: number;
    readonly expiresAt: Date;
    readonly reminderEmail: string | null;
    readonly reminderSentAt: Date | null;
  },
  now: Date = new Date(),
): boolean {
  return (
    Boolean(row.reminderEmail) &&
    row.reminderSentAt === null &&
    row.status === "active" &&
    row.submissionCount === 0 &&
    row.expiresAt.getTime() > now.getTime()
  );
}
