import { randomUUID } from "node:crypto";
import { query, withTransaction } from "@/lib/db";
import { dispatchBackgroundJobHandler } from "@/lib/jobs/handlers";

export const DEFAULT_JOB_MAX_ATTEMPTS = 5;
export const DEFAULT_JOB_BATCH_LIMIT = 20;
export const MAX_JOB_BATCH_LIMIT = 100;

export interface ClaimedJobRow {
  readonly id: string;
  readonly job_type: string;
  readonly payload_json: unknown;
  readonly attempts: number;
  readonly max_attempts: number;
}

export interface ProcessJobBatchResult {
  readonly claimed: number;
  readonly completed: number;
  readonly failed: number;
  readonly dead_letter: number;
}

/**
 * Computes bounded exponential backoff delay in seconds: 30s * 4^(attempt - 1), capped at 1 hour.
 */
export function computeJobBackoffSeconds(attempt: number): number {
  const normalizedAttempt = Number.isFinite(attempt)
    ? Math.max(1, Math.floor(attempt))
    : 1;
  return Math.min(3600, 30 * 4 ** (normalizedAttempt - 1));
}

async function scrubDeadLetterReminderEmail(
  payloadJson: unknown,
): Promise<void> {
  if (
    typeof payloadJson !== "object" ||
    payloadJson === null ||
    Array.isArray(payloadJson)
  ) {
    return;
  }
  const obj = payloadJson as { target_kind?: unknown; target_id?: unknown };
  if (typeof obj.target_id !== "string") return;
  if (obj.target_kind === "transfer") {
    await query(
      `UPDATE transfers
       SET reminder_email = NULL,
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
       WHERE id = $1
         AND reminder_email IS NOT NULL`,
      [obj.target_id],
    );
  } else if (obj.target_kind === "dropbox") {
    await query(
      `UPDATE dropboxes
       SET reminder_email = NULL,
           reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
       WHERE id = $1
         AND reminder_email IS NOT NULL`,
      [obj.target_id],
    );
  }
}

/**
 * Redacts PII fields from email.send payloads before returning dead-letter diagnostics.
 */
export function sanitizeDeadLetterPayload(
  jobType: string,
  payloadJson: unknown,
): Record<string, unknown> {
  if (jobType === "email.send") {
    return { redacted: true };
  }
  if (typeof payloadJson === "object" && payloadJson !== null && !Array.isArray(payloadJson)) {
    return payloadJson as Record<string, unknown>;
  }
  return {};
}

function sanitizeJobErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "Background job failed.";
  return raw
    .replace(/\S+@\S+/g, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 300);
}

export async function enqueueJob(
  jobType: string,
  payload: Record<string, unknown> = {},
  options?: { maxAttempts?: number; runAt?: Date },
): Promise<{ id: string }> {
  const maxAttempts = Math.min(
    20,
    Math.max(1, Math.floor(options?.maxAttempts ?? DEFAULT_JOB_MAX_ATTEMPTS)),
  );
  const runAt = options?.runAt ?? new Date();
  const res = await query<{ id: string }>(
    `INSERT INTO background_jobs (job_type, payload_json, max_attempts, run_at)
     VALUES ($1, $2::jsonb, $3, $4)
     RETURNING id`,
    [jobType, JSON.stringify(payload), maxAttempts, runAt.toISOString()],
  );
  return res.rows[0]!;
}

/**
 * Recovers stale running locks older than 5 minutes, then claims a batch of due jobs
 * using `FOR UPDATE SKIP LOCKED` and commits immediately before execution.
 */
export async function claimNextJobs(
  limit: number = DEFAULT_JOB_BATCH_LIMIT,
  workerId: string = `worker-${randomUUID().slice(0, 8)}`,
  jobTypes?: readonly string[],
): Promise<ClaimedJobRow[]> {
  const boundedLimit = Math.min(
    MAX_JOB_BATCH_LIMIT,
    Math.max(1, Math.floor(limit)),
  );

  const { claimedRows, deadLetterReminderPayloads } = await withTransaction(
    async (client) => {
      const expiredLocksRes = await client.query<{
        status: string;
        job_type: string;
        payload_json: unknown;
      }>(
        `UPDATE background_jobs
         SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'failed' END,
             run_at = CASE WHEN attempts >= max_attempts THEN run_at ELSE NOW() END,
             locked_at = NULL,
             locked_by = NULL,
             payload_json = CASE WHEN attempts >= max_attempts AND job_type = 'email.send' THEN '{}'::jsonb ELSE payload_json END,
             last_error = COALESCE(last_error, 'Worker lock expired after 5 minutes.')
         WHERE status = 'running'
           AND locked_at <= NOW() - INTERVAL '5 minutes'
         RETURNING status, job_type, payload_json`,
      );

      const expiredReminderPayloads = expiredLocksRes.rows
        .filter((r) => r.status === "dead_letter" && r.job_type === "reminder.send")
        .map((r) => r.payload_json);

      const hasTypeFilter = Array.isArray(jobTypes) && jobTypes.length > 0;
      const dueRes = hasTypeFilter
        ? await client.query<ClaimedJobRow>(
            `SELECT id, job_type, payload_json, attempts, max_attempts
             FROM background_jobs
             WHERE status IN ('pending', 'failed')
               AND run_at <= NOW()
               AND job_type = ANY($2::text[])
             ORDER BY run_at ASC
             LIMIT $1
             FOR UPDATE SKIP LOCKED`,
            [boundedLimit, [...jobTypes]],
          )
        : await client.query<ClaimedJobRow>(
            `SELECT id, job_type, payload_json, attempts, max_attempts
             FROM background_jobs
             WHERE status IN ('pending', 'failed')
               AND run_at <= NOW()
             ORDER BY run_at ASC
             LIMIT $1
             FOR UPDATE SKIP LOCKED`,
            [boundedLimit],
          );

      if (dueRes.rows.length === 0) {
        return {
          claimedRows: [] as ClaimedJobRow[],
          deadLetterReminderPayloads: expiredReminderPayloads,
        };
      }

      const claimedIds = dueRes.rows.map((r) => r.id);
      const updatedRes = await client.query<ClaimedJobRow>(
        `UPDATE background_jobs
         SET status = 'running',
             locked_at = NOW(),
             locked_by = $2,
             attempts = attempts + 1
         WHERE id = ANY($1::uuid[])
         RETURNING id, job_type, payload_json, attempts, max_attempts`,
        [claimedIds, workerId],
      );

      return {
        claimedRows: updatedRes.rows,
        deadLetterReminderPayloads: expiredReminderPayloads,
      };
    },
  );

  for (const expiredPayload of deadLetterReminderPayloads) {
    await scrubDeadLetterReminderEmail(expiredPayload).catch(() => undefined);
  }

  return claimedRows;
}

/**
 * Claims and executes due background jobs outside open Postgres transactions,
 * recording completion, exponential backoff retries, or dead-letter transitions.
 */
export async function processJobBatch(options?: {
  limit?: number;
  workerId?: string;
  jobTypes?: readonly string[];
}): Promise<ProcessJobBatchResult> {
  const claimed = await claimNextJobs(
    options?.limit ?? DEFAULT_JOB_BATCH_LIMIT,
    options?.workerId,
    options?.jobTypes,
  );

  let completed = 0;
  let failed = 0;
  let deadLetter = 0;

  for (const job of claimed) {
    try {
      await dispatchBackgroundJobHandler(job.job_type, job.payload_json);
      completed += 1;
      await query(
        `UPDATE background_jobs
         SET status = 'completed',
             completed_at = NOW(),
             locked_at = NULL,
             locked_by = NULL,
             last_error = NULL,
             payload_json = CASE WHEN job_type = 'email.send' THEN '{}'::jsonb ELSE payload_json END
         WHERE id = $1`,
        [job.id],
      );
    } catch (err) {
      const errorMsg = sanitizeJobErrorMessage(err);
      if (job.attempts >= job.max_attempts) {
        deadLetter += 1;
        await query(
          `UPDATE background_jobs
           SET status = 'dead_letter',
               locked_at = NULL,
               locked_by = NULL,
               last_error = $2,
               payload_json = CASE WHEN job_type = 'email.send' THEN '{}'::jsonb ELSE payload_json END
           WHERE id = $1`,
          [job.id, errorMsg],
        );
        if (job.job_type === "reminder.send") {
          await scrubDeadLetterReminderEmail(job.payload_json).catch(
            () => undefined,
          );
        }
      } else {
        failed += 1;
        const delaySec = computeJobBackoffSeconds(job.attempts);
        await query(
          `UPDATE background_jobs
           SET status = 'failed',
               run_at = NOW() + make_interval(secs => $3),
               locked_at = NULL,
               locked_by = NULL,
               last_error = $2
           WHERE id = $1`,
          [job.id, errorMsg, delaySec],
        );
      }
    }
  }

  return {
    claimed: claimed.length,
    completed,
    failed,
    dead_letter: deadLetter,
  };
}
