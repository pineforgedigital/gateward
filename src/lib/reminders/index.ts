import { z } from "zod";
import { query } from "@/lib/db";
import { enqueueJob } from "@/lib/jobs/worker";

export const REMINDER_OFFSET_OPTIONS = [6, 24] as const;
export type ReminderOffsetHours = (typeof REMINDER_OFFSET_OPTIONS)[number];

export const reminderOffsetHoursSchema = z
  .number()
  .int()
  .refine(
    (v): v is ReminderOffsetHours => v === 6 || v === 24,
    "Reminder offset must be 6 or 24 hours before expiry.",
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

/**
 * Schedules a privacy-safe `reminder.send` background job carrying ONLY `{ target_kind, target_id }`
 * (zero email PII stored inside `background_jobs`).
 */
export async function enqueueExpiryReminderJob(params: {
  targetKind: "transfer" | "dropbox";
  targetId: string;
  expiresAt: Date;
  offsetHours: ReminderOffsetHours;
}): Promise<{ id: string }> {
  const triggerMs = Math.max(
    Date.now(),
    params.expiresAt.getTime() - params.offsetHours * 3600 * 1000,
  );
  return enqueueJob(
    "reminder.send",
    {
      target_kind: params.targetKind,
      target_id: params.targetId,
    },
    { runAt: new Date(triggerMs) },
  );
}

/**
 * Immediately scrubs stored reminder PII on a transfer or dropbox.
 */
export async function scrubReminderEmailOnTarget(
  targetKind: "transfer" | "dropbox",
  targetId: string,
): Promise<void> {
  if (targetKind === "transfer") {
    await query(
      `UPDATE transfers
       SET reminder_email = NULL,
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
       WHERE id = $1
         AND reminder_email IS NOT NULL`,
      [targetId],
    );
    return;
  }

  await query(
    `UPDATE dropboxes
     SET reminder_email = NULL,
         reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
     WHERE id = $1
       AND reminder_email IS NOT NULL`,
    [targetId],
  );
}
