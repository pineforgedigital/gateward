import { randomUUID } from "node:crypto";
import { query, withTransaction } from "@/lib/db";
import { dispatchBackgroundJobHandler } from "@/lib/jobs/handlers";

export const DEFAULT_JOB_MAX_ATTEMPTS = 5;
export const DEFAULT_JOB_BATCH_LIMIT = 20;
export const MAX_JOB_BATCH_LIMIT = 100;
export const JOB_LEASE_HEARTBEAT_MS = 90_000;
export const PERIODIC_JOB_TYPES = [
  "reaper.sweep",
  "webhooks.dispatch",
  "sentinel.sweep",
] as const;

export type PeriodicJobType = (typeof PERIODIC_JOB_TYPES)[number];

export function isPeriodicJobType(jobType: string): jobType is PeriodicJobType {
  return (PERIODIC_JOB_TYPES as readonly string[]).includes(jobType);
}

/**
 * Detects PostgreSQL unique-constraint conflicts (`23505`) on `idx_background_jobs_periodic_unique`.
 */
export function isPeriodicJobUniqueConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const pgErr = error as { code?: unknown; constraint?: unknown };
  if (pgErr.code !== "23505") {
    return false;
  }
  return (
    pgErr.constraint === undefined ||
    pgErr.constraint === "idx_background_jobs_periodic_unique"
  );
}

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

/**
 * Enqueues a singleton periodic job (`reaper.sweep` or `webhooks.dispatch`) only when no
 * active (`pending`, `running`, or `failed`) job of that type exists. Handles `23505`
 * unique-constraint races cleanly without failing the caller.
 */
export async function enqueuePeriodicJobIfAbsent(
  jobType: PeriodicJobType,
  options?: { maxAttempts?: number; runAt?: Date },
): Promise<{ enqueued: boolean; id: string | null }> {
  const maxAttempts = Math.min(
    20,
    Math.max(1, Math.floor(options?.maxAttempts ?? DEFAULT_JOB_MAX_ATTEMPTS)),
  );
  const runAt = options?.runAt ?? new Date();
  try {
    const res = await query<{ id: string }>(
      `INSERT INTO background_jobs (job_type, payload_json, max_attempts, run_at)
       VALUES ($1, '{}'::jsonb, $2, $3)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [jobType, maxAttempts, runAt.toISOString()],
    );
    const id = res.rows[0]?.id ?? null;
    return { enqueued: id !== null, id };
  } catch (error) {
    if (isPeriodicJobUniqueConflict(error)) {
      return { enqueued: false, id: null };
    }
    throw error;
  }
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
  if (isPeriodicJobType(jobType)) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const inserted = await enqueuePeriodicJobIfAbsent(jobType, {
        maxAttempts,
        runAt,
      });
      if (inserted.id) {
        return { id: inserted.id };
      }
      const existing = await query<{ id: string }>(
        `SELECT id
         FROM background_jobs
         WHERE job_type = $1
           AND status IN ('pending', 'running', 'failed')
         ORDER BY created_at DESC
         LIMIT 1`,
        [jobType],
      );
      if (existing.rows[0]?.id) {
        return { id: existing.rows[0].id };
      }
    }
    throw new Error(`Failed to enqueue or locate active periodic job ${jobType}.`);
  }

  const res = await query<{ id: string }>(
    `INSERT INTO background_jobs (job_type, payload_json, max_attempts, run_at)
     VALUES ($1, $2::jsonb, $3, $4)
     RETURNING id`,
    [jobType, JSON.stringify(payload), maxAttempts, runAt.toISOString()],
  );
  return res.rows[0]!;
}

/**
 * Generates a collision-resistant worker identifier even when containers run as PID 1.
 */
export function generateWorkerId(prefix: string = "worker"): string {
  const safePrefix = prefix.trim() || "worker";
  return `${safePrefix}-${process.pid}-${randomUUID().slice(0, 12)}`;
}

/**
 * Recovers stale running locks older than 5 minutes, then claims a batch of due jobs
 * using `FOR UPDATE SKIP LOCKED` and commits immediately before execution.
 */
export async function claimNextJobs(
  limit: number = DEFAULT_JOB_BATCH_LIMIT,
  workerId: string = generateWorkerId("worker"),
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
        `WITH stale AS (
           SELECT id
           FROM background_jobs
           WHERE status = 'running'
             AND locked_at <= NOW() - INTERVAL '5 minutes'
           ORDER BY locked_at ASC
           LIMIT 100
           FOR UPDATE SKIP LOCKED
         )
         UPDATE background_jobs bj
         SET status = CASE WHEN bj.attempts >= bj.max_attempts THEN 'dead_letter' ELSE 'failed' END,
             run_at = CASE WHEN bj.attempts >= bj.max_attempts THEN bj.run_at ELSE NOW() END,
             locked_at = NULL,
             locked_by = NULL,
             payload_json = CASE WHEN bj.attempts >= bj.max_attempts AND bj.job_type = 'email.send' THEN '{}'::jsonb ELSE bj.payload_json END,
             last_error = 'Worker lock expired after 5 minutes.'
         FROM stale s
         WHERE bj.id = s.id
         RETURNING bj.status, bj.job_type, bj.payload_json`,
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
 * Renews `locked_at` for an active job only while this worker still owns its `locked_by` lease.
 */
export async function heartbeatJobLease(
  jobId: string,
  workerId: string,
): Promise<boolean> {
  const res = await query<{ id: string }>(
    `UPDATE background_jobs
     SET locked_at = NOW()
     WHERE id = $1
       AND status = 'running'
       AND locked_by = $2
     RETURNING id`,
    [jobId, workerId],
  );
  return (res.rowCount ?? 0) === 1;
}

/**
 * Renews `locked_at` for all remaining claimed jobs in an active batch owned by `workerId`.
 */
export async function heartbeatBatchJobLeases(
  jobIds: readonly string[],
  workerId: string,
): Promise<number> {
  if (jobIds.length === 0) {
    return 0;
  }
  const res = await query<{ id: string }>(
    `UPDATE background_jobs
     SET locked_at = NOW()
     WHERE id = ANY($1::uuid[])
       AND status = 'running'
       AND locked_by = $2
     RETURNING id`,
    [jobIds, workerId],
  );
  return res.rowCount ?? 0;
}

/**
 * Marks a claimed job completed only if the worker still owns the active `locked_by` fence.
 */
export async function completeClaimedJob(
  jobId: string,
  workerId: string,
): Promise<boolean> {
  const res = await query<{ id: string }>(
    `UPDATE background_jobs
     SET status = 'completed',
         completed_at = NOW(),
         locked_at = NULL,
         locked_by = NULL,
         last_error = NULL,
         payload_json = CASE WHEN job_type = 'email.send' THEN '{}'::jsonb ELSE payload_json END
     WHERE id = $1
       AND status = 'running'
       AND locked_by = $2
     RETURNING id`,
    [jobId, workerId],
  );
  return (res.rowCount ?? 0) === 1;
}

/**
 * Transitions a failed job to `'dead_letter'` or `'failed'` only if the worker still owns `locked_by`.
 */
export async function failClaimedJob(params: {
  job: ClaimedJobRow;
  workerId: string;
  errorMessage: string;
}): Promise<{ readonly transition: "dead_letter" | "failed" | "lease_lost" }> {
  const { job, workerId, errorMessage } = params;
  if (job.attempts >= job.max_attempts) {
    const res = await query<{ id: string }>(
      `UPDATE background_jobs
       SET status = 'dead_letter',
           locked_at = NULL,
           locked_by = NULL,
           last_error = $2,
           payload_json = CASE WHEN job_type = 'email.send' THEN '{}'::jsonb ELSE payload_json END
       WHERE id = $1
         AND status = 'running'
         AND locked_by = $3
       RETURNING id`,
      [job.id, errorMessage, workerId],
    );
    if ((res.rowCount ?? 0) === 0) {
      return { transition: "lease_lost" };
    }
    if (job.job_type === "reminder.send") {
      await scrubDeadLetterReminderEmail(job.payload_json).catch(
        () => undefined,
      );
    }
    return { transition: "dead_letter" };
  }

  const delaySec = computeJobBackoffSeconds(job.attempts);
  const res = await query<{ id: string }>(
    `UPDATE background_jobs
     SET status = 'failed',
         run_at = NOW() + make_interval(secs => $3),
         locked_at = NULL,
         locked_by = NULL,
         last_error = $2
     WHERE id = $1
       AND status = 'running'
       AND locked_by = $4
     RETURNING id`,
    [job.id, errorMessage, delaySec, workerId],
  );
  if ((res.rowCount ?? 0) === 0) {
    return { transition: "lease_lost" };
  }
  return { transition: "failed" };
}

/**
 * Claims and executes due background jobs outside open Postgres transactions,
 * renewing active leases across the full remaining batch via periodic heartbeats
 * and fencing completion/failure updates.
 */
export async function processJobBatch(options?: {
  limit?: number;
  workerId?: string;
  jobTypes?: readonly string[];
  heartbeatIntervalMs?: number;
  shouldStop?: () => boolean;
}): Promise<ProcessJobBatchResult> {
  const resolvedWorkerId = options?.workerId ?? generateWorkerId("worker");
  const claimed = await claimNextJobs(
    options?.limit ?? DEFAULT_JOB_BATCH_LIMIT,
    resolvedWorkerId,
    options?.jobTypes,
  );

  let completed = 0;
  let failed = 0;
  let deadLetter = 0;

  if (claimed.length === 0) {
    return {
      claimed: 0,
      completed: 0,
      failed: 0,
      dead_letter: 0,
    };
  }

  const remainingJobIds = new Set<string>(claimed.map((j) => j.id));
  const heartbeatIntervalMs =
    typeof options?.heartbeatIntervalMs === "number" &&
    Number.isFinite(options.heartbeatIntervalMs) &&
    options.heartbeatIntervalMs > 0
      ? options.heartbeatIntervalMs
      : JOB_LEASE_HEARTBEAT_MS;

  let leaseLost = false;
  let activeHeartbeat: Promise<void> | null = null;
  const heartbeatTimer = setInterval(() => {
    if (remainingJobIds.size === 0 || activeHeartbeat) {
      return;
    }
    const snapshotIds = Array.from(remainingJobIds);
    activeHeartbeat = heartbeatBatchJobLeases(snapshotIds, resolvedWorkerId)
      .then((renewed) => {
        if (snapshotIds.length > 0 && renewed === 0) {
          leaseLost = true;
        }
      })
      .catch(() => {
        leaseLost = true;
      })
      .finally(() => {
        activeHeartbeat = null;
      });
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  try {
    for (const job of claimed) {
      if (leaseLost || options?.shouldStop?.()) {
        const unstartedIds = Array.from(remainingJobIds);
        if (unstartedIds.length > 0) {
          await query(
            `UPDATE background_jobs
             SET status = 'pending',
                 attempts = GREATEST(0, attempts - 1),
                 locked_at = NULL,
                 locked_by = NULL
             WHERE id = ANY($1::uuid[])
               AND status = 'running'
               AND locked_by = $2`,
            [unstartedIds, resolvedWorkerId],
          ).catch(() => undefined);
          remainingJobIds.clear();
        }
        break;
      }
      try {
        await dispatchBackgroundJobHandler(job.job_type, job.payload_json);
        const finished = await completeClaimedJob(job.id, resolvedWorkerId);
        if (finished) {
          completed += 1;
        }
      } catch (err) {
        const errorMsg = sanitizeJobErrorMessage(err);
        const outcome = await failClaimedJob({
          job,
          workerId: resolvedWorkerId,
          errorMessage: errorMsg,
        });
        if (outcome.transition === "dead_letter") {
          deadLetter += 1;
        } else if (outcome.transition === "failed") {
          failed += 1;
        }
      } finally {
        remainingJobIds.delete(job.id);
      }
    }
  } finally {
    clearInterval(heartbeatTimer);
    if (activeHeartbeat) {
      await activeHeartbeat;
    }
  }

  return {
    claimed: claimed.length,
    completed,
    failed,
    dead_letter: deadLetter,
  };
}
