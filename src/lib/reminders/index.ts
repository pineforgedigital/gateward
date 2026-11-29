import { query } from "@/lib/db";
import { enqueueJob } from "@/lib/jobs/worker";
import type { ReminderOffsetHours } from "@/lib/reminders/constants";

export * from "@/lib/reminders/constants";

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
 * Schedules a privacy-safe `reminder.send` job tied to a `dropbox_reminder_schedules` checkpoint.
 */
export async function enqueueDropboxScheduleReminderJob(params: {
  dropboxId: string;
  scheduleId: string;
  scheduledFor: Date;
}): Promise<{ id: string }> {
  return enqueueJob(
    "reminder.send",
    {
      target_kind: "dropbox",
      target_id: params.dropboxId,
      schedule_id: params.scheduleId,
    },
    { runAt: params.scheduledFor },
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
