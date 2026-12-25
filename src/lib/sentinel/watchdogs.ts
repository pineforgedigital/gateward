import {
  getPool,
  query,
  resolveDatabasePoolMax,
} from "@/lib/db";
import {
  getDirectEmailSent24hCount,
  resolveResendApiConfig,
} from "@/lib/email/mailer";
import {
  dispatchPendingSentinelAlerts,
  isSentinelWebhookConfigured,
  type SentinelAlertDispatchSummary,
} from "@/lib/sentinel/alerts";
import {
  pruneOldSentinelHistory,
  pruneOldSentinelTelemetry,
  rollupSentinelBaselines,
} from "@/lib/sentinel/baselines";
import {
  enqueueSentinelAlert,
  expireElapsedContainments,
  withSentinelSweepLock,
} from "@/lib/sentinel/repository";
import type { SentinelSeverity } from "@/lib/sentinel/types";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";
import { checkDefaultStorageHealth } from "@/lib/storage/s3";

export type SentinelWatchdogStatus =
  | "healthy"
  | "warning"
  | "degraded"
  | "critical";

export type SentinelWatchdogId =
  | "email_quota"
  | "storage_reaper"
  | "database_pool"
  | "worker_queues"
  | "webhooks_billing";

export interface SentinelWatchdogCheck {
  readonly id: SentinelWatchdogId;
  readonly name: string;
  readonly status: SentinelWatchdogStatus;
  readonly summary: string;
  readonly metrics: Readonly<Record<string, string | number | boolean | null>>;
}

export interface SentinelHealthSnapshot {
  readonly overallStatus: SentinelWatchdogStatus;
  readonly checkedAt: string;
  readonly checks: readonly SentinelWatchdogCheck[];
}

export interface SentinelRawHealthSignals {
  readonly emailConfigured: boolean;
  readonly usingResendApi: boolean;
  readonly isProduction: boolean;
  readonly emailSent24h: number;
  readonly emailFailed24h: number;
  readonly emailDeadLetter24h: number;
  readonly emailDailyQuota: number;
  readonly storageHealthy: boolean;
  readonly activeStorageBytes: number;
  readonly storageQuotaBytes: number;
  readonly unpurgedExpiredOrBurned: number;
  readonly dbHealthy: boolean;
  readonly dbLatencyMs: number;
  readonly poolTotal: number;
  readonly poolIdle: number;
  readonly poolWaiting: number;
  readonly poolMax: number;
  readonly jobsPending: number;
  readonly jobsFailed: number;
  readonly jobsDeadLetter: number;
  readonly jobsOverdue: number;
  readonly lastJobCompletedAt: string | null;
  readonly webhookPending24h: number;
  readonly webhookFailed24h: number;
  readonly webhookDeadLetter24h: number;
  readonly billingEvents24h: number;
}

export const DEFAULT_EMAIL_DAILY_QUOTA = 100;
export const DEFAULT_STORAGE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return fallback;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const STATUS_RANK: Record<SentinelWatchdogStatus, number> = {
  healthy: 0,
  warning: 1,
  degraded: 2,
  critical: 3,
};

function worstStatus(
  statuses: readonly SentinelWatchdogStatus[],
): SentinelWatchdogStatus {
  let current: SentinelWatchdogStatus = "healthy";
  for (const s of statuses) {
    if (STATUS_RANK[s] > STATUS_RANK[current]) {
      current = s;
    }
  }
  return current;
}

function severityForWatchdogStatus(
  status: SentinelWatchdogStatus,
): SentinelSeverity {
  if (status === "critical") return "critical";
  if (status === "degraded") return "high";
  if (status === "warning") return "medium";
  return "info";
}

/**
 * Purely derives the 5 Sentinel health & quota watchdog checks from raw metrics.
 */
export function deriveSentinelWatchdogSnapshot(
  signals: SentinelRawHealthSignals,
  nowMs: number = Date.now(),
): SentinelHealthSnapshot {
  const emailQuota = Math.max(1, signals.emailDailyQuota);
  const emailRatio = signals.emailSent24h / emailQuota;
  let emailStatus: SentinelWatchdogStatus = "healthy";
  let emailSummary = `Email delivery operational (${signals.emailSent24h}/${emailQuota} daily quota used).`;

  if (!signals.emailConfigured && signals.isProduction) {
    emailStatus = "critical";
    emailSummary = "Outbound email transport is not configured in production.";
  } else if (signals.emailDeadLetter24h > 0 || emailRatio >= 0.95) {
    emailStatus = "degraded";
    emailSummary =
      signals.emailDeadLetter24h > 0
        ? `${signals.emailDeadLetter24h} dead-letter email job(s) in the last 24h.`
        : `Email volume at ${Math.round(emailRatio * 100)}% of daily quota.`;
  } else if (signals.emailFailed24h > 0 || emailRatio >= 0.8 || !signals.emailConfigured) {
    emailStatus = "warning";
    emailSummary = !signals.emailConfigured
      ? "Outbound email transport is using dev fallback."
      : signals.emailFailed24h > 0
        ? `${signals.emailFailed24h} email job(s) awaiting retry.`
        : `Email volume approaching daily quota (${Math.round(emailRatio * 100)}%).`;
  }

  const storageQuota = Math.max(1, signals.storageQuotaBytes);
  const storageRatio = signals.activeStorageBytes / storageQuota;
  let storageStatus: SentinelWatchdogStatus = "healthy";
  let storageSummary = `Object storage reachable; ${signals.unpurgedExpiredOrBurned} unpurged expired/burned transfer(s).`;

  if (!signals.storageHealthy) {
    storageStatus = "critical";
    storageSummary = "Primary encrypted object storage health probe failed.";
  } else if (storageRatio >= 0.95 || signals.unpurgedExpiredOrBurned > 100) {
    storageStatus = "degraded";
    storageSummary =
      signals.unpurgedExpiredOrBurned > 100
        ? `Reaper backlog elevated: ${signals.unpurgedExpiredOrBurned} unpurged transfers.`
        : `Active ciphertext footprint at ${Math.round(storageRatio * 100)}% of configured storage quota.`;
  } else if (storageRatio >= 0.8 || signals.unpurgedExpiredOrBurned > 25) {
    storageStatus = "warning";
    storageSummary =
      signals.unpurgedExpiredOrBurned > 25
        ? `${signals.unpurgedExpiredOrBurned} expired/burned transfers pending reaper purge.`
        : `Storage footprint at ${Math.round(storageRatio * 100)}% of configured quota.`;
  }

  const poolMax = Math.max(1, signals.poolMax);
  const poolActive = Math.max(0, signals.poolTotal - signals.poolIdle);
  const poolRatio = poolActive / poolMax;
  let dbStatus: SentinelWatchdogStatus = "healthy";
  let dbSummary = `PostgreSQL responsive (${signals.dbLatencyMs}ms); pool ${poolActive}/${poolMax} active (${signals.poolIdle} idle).`;

  if (!signals.dbHealthy) {
    dbStatus = "critical";
    dbSummary = "PostgreSQL connectivity probe failed.";
  } else if (signals.poolWaiting > 0 || signals.dbLatencyMs > 1000) {
    dbStatus = "degraded";
    dbSummary =
      signals.poolWaiting > 0
        ? `${signals.poolWaiting} connection(s) waiting on PostgreSQL pool.`
        : `PostgreSQL probe latency elevated (${signals.dbLatencyMs}ms).`;
  } else if (poolRatio >= 0.8 || signals.dbLatencyMs > 250) {
    dbStatus = "warning";
    dbSummary = `PostgreSQL pool utilization ${Math.round(poolRatio * 100)}% (${signals.dbLatencyMs}ms).`;
  }

  let workerStatus: SentinelWatchdogStatus = "healthy";
  let workerSummary = `Worker queues healthy (${signals.jobsPending} pending, ${signals.jobsDeadLetter} dead-letter).`;

  if (signals.jobsDeadLetter > 0) {
    workerStatus = "degraded";
    workerSummary = `${signals.jobsDeadLetter} dead-letter background job(s) require attention.`;
  } else if (signals.jobsOverdue > 0 || signals.jobsFailed > 0) {
    workerStatus = "warning";
    workerSummary =
      signals.jobsOverdue > 0
        ? `${signals.jobsOverdue} background job(s) overdue by >15m.`
        : `${signals.jobsFailed} background job(s) retrying after transient failure.`;
  }

  let webhookStatus: SentinelWatchdogStatus = "healthy";
  let webhookSummary = `Webhooks & billing healthy (${signals.billingEvents24h} billing events, ${signals.webhookPending24h} pending webhooks).`;

  if (signals.webhookDeadLetter24h > 0) {
    webhookStatus = "degraded";
    webhookSummary = `${signals.webhookDeadLetter24h} webhook delivery(s) moved to dead-letter in the last 24h.`;
  } else if (signals.webhookFailed24h > 0) {
    webhookStatus = "warning";
    webhookSummary = `${signals.webhookFailed24h} webhook delivery(s) retrying in the last 24h.`;
  }

  const checks: readonly SentinelWatchdogCheck[] = [
    {
      id: "email_quota",
      name: "Email & Resend Quota",
      status: emailStatus,
      summary: emailSummary,
      metrics: {
        provider: signals.usingResendApi ? "resend" : "smtp",
        configured: signals.emailConfigured,
        sent_24h: signals.emailSent24h,
        daily_quota: emailQuota,
        failed_24h: signals.emailFailed24h,
        dead_letter_24h: signals.emailDeadLetter24h,
      },
    },
    {
      id: "storage_reaper",
      name: "Storage (R2/BYOS) & Reaper",
      status: storageStatus,
      summary: storageSummary,
      metrics: {
        storage_healthy: signals.storageHealthy,
        active_bytes: signals.activeStorageBytes,
        quota_bytes: storageQuota,
        unpurged_transfers: signals.unpurgedExpiredOrBurned,
      },
    },
    {
      id: "database_pool",
      name: "PostgreSQL & Pool",
      status: dbStatus,
      summary: dbSummary,
      metrics: {
        db_healthy: signals.dbHealthy,
        latency_ms: signals.dbLatencyMs,
        pool_total: signals.poolTotal,
        pool_idle: signals.poolIdle,
        pool_waiting: signals.poolWaiting,
        pool_max: poolMax,
      },
    },
    {
      id: "worker_queues",
      name: "Worker & Queues",
      status: workerStatus,
      summary: workerSummary,
      metrics: {
        pending: signals.jobsPending,
        failed: signals.jobsFailed,
        dead_letter: signals.jobsDeadLetter,
        overdue_15m: signals.jobsOverdue,
        last_completed_at: signals.lastJobCompletedAt,
      },
    },
    {
      id: "webhooks_billing",
      name: "Webhooks & Billing",
      status: webhookStatus,
      summary: webhookSummary,
      metrics: {
        webhook_pending_24h: signals.webhookPending24h,
        webhook_failed_24h: signals.webhookFailed24h,
        webhook_dead_letter_24h: signals.webhookDeadLetter24h,
        billing_events_24h: signals.billingEvents24h,
      },
    },
  ];

  return {
    overallStatus: worstStatus(checks.map((c) => c.status)),
    checkedAt: new Date(nowMs).toISOString(),
    checks,
  };
}

/**
 * Queries real PostgreSQL, storage, email, worker, and webhook metrics to build
 * the current Sentinel health & quota snapshot.
 */
export async function collectSentinelHealthSnapshot(
  env: Record<string, string | undefined> = process.env,
): Promise<SentinelHealthSnapshot> {
  const emailDailyQuota = parsePositiveInt(
    env.SENTINEL_EMAIL_DAILY_QUOTA,
    DEFAULT_EMAIL_DAILY_QUOTA,
  );
  const storageQuotaBytes = parsePositiveInt(
    env.SENTINEL_STORAGE_QUOTA_BYTES,
    DEFAULT_STORAGE_QUOTA_BYTES,
  );
  const pool = getPool();
  const poolMax = resolveDatabasePoolMax(env);

  let dbHealthy = false;
  let dbLatencyMs = 0;
  const startedMs = Date.now();
  try {
    await query("SELECT 1");
    dbHealthy = true;
    dbLatencyMs = Math.max(0, Date.now() - startedMs);
  } catch {
    dbHealthy = false;
    dbLatencyMs = Math.max(0, Date.now() - startedMs);
  }

  const storageHealthy = await checkDefaultStorageHealth().catch(() => false);

  const directEmailSent24h =
    typeof getDirectEmailSent24hCount === "function"
      ? getDirectEmailSent24hCount()
      : 0;
  let emailSent24h = directEmailSent24h;
  let emailFailed24h = 0;
  let emailDeadLetter24h = 0;
  let activeStorageBytes = 0;
  let unpurgedExpiredOrBurned = 0;
  let jobsPending = 0;
  let jobsFailed = 0;
  let jobsDeadLetter = 0;
  let jobsOverdue = 0;
  let lastJobCompletedAt: string | null = null;
  let webhookPending24h = 0;
  let webhookFailed24h = 0;
  let webhookDeadLetter24h = 0;
  let billingEvents24h = 0;

  if (dbHealthy) {
    const [transfersRes, jobsRes, webhooksRes, billingRes] = await Promise.all([
      query<{
        active_bytes: string | number;
        unpurged_count: number;
      }>(
        `SELECT
           (
             (SELECT COALESCE(SUM(total_size_bytes), 0)::bigint FROM transfers WHERE status IN ('pending', 'active') AND storage_purged_at IS NULL AND expires_at > NOW()) +
             (SELECT COALESCE(SUM(used_bytes), 0)::bigint FROM exchange_rooms WHERE status = 'active' AND storage_purged_at IS NULL AND expires_at > NOW())
           ) AS active_bytes,
           (
             (SELECT COUNT(*)::int FROM transfers WHERE status IN ('expired', 'burned') AND storage_purged_at IS NULL) +
             (SELECT COUNT(*)::int FROM exchange_rooms WHERE status IN ('expired', 'burned') AND storage_purged_at IS NULL)
           ) AS unpurged_count`,
      ).catch(() => null),
      query<{
        email_sent_24h: number;
        email_failed_24h: number;
        email_dead_letter_24h: number;
        pending_count: number;
        failed_count: number;
        dead_letter_count: number;
        overdue_count: number;
        last_completed_at: Date | null;
        direct_email_sent_24h: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE job_type = 'email.send' AND status = 'completed' AND created_at >= NOW() - INTERVAL '24 hours')::int AS email_sent_24h,
           COUNT(*) FILTER (WHERE job_type = 'email.send' AND status = 'failed' AND created_at >= NOW() - INTERVAL '24 hours')::int AS email_failed_24h,
           COUNT(*) FILTER (WHERE job_type = 'email.send' AND status = 'dead_letter' AND created_at >= NOW() - INTERVAL '24 hours')::int AS email_dead_letter_24h,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
           COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_count,
           COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter_count,
           COUNT(*) FILTER (WHERE status IN ('pending', 'failed') AND run_at < NOW() - INTERVAL '15 minutes')::int AS overdue_count,
           MAX(completed_at) AS last_completed_at,
           COALESCE((
             SELECT SUM(event_count)::int
             FROM sentinel_telemetry_buckets
             WHERE scope_type = 'global'
               AND scope_key = 'email_direct'
               AND signal_type = 'email.direct_sent'
               AND window_minutes = 60
               AND bucket_start >= NOW() - INTERVAL '24 hours'
           ), 0) AS direct_email_sent_24h
         FROM background_jobs`,
      ).catch(() => null),
      query<{
        pending_24h: number;
        failed_24h: number;
        dead_letter_24h: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_24h,
           COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_24h,
           COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter_24h
         FROM webhook_deliveries
         WHERE created_at >= NOW() - INTERVAL '24 hours'`,
      ).catch(() => null),
      query<{ events_24h: number }>(
        `SELECT COUNT(*)::int AS events_24h
         FROM billing_webhook_events
         WHERE processed_at >= NOW() - INTERVAL '24 hours'`,
      ).catch(() => null),
    ]);

    const tr = transfersRes?.rows[0];
    if (tr) {
      activeStorageBytes = Number(tr.active_bytes ?? 0);
      unpurgedExpiredOrBurned = tr.unpurged_count ?? 0;
    }

    const jr = jobsRes?.rows[0];
    if (jr) {
      emailSent24h =
        (jr.email_sent_24h ?? 0) +
        Math.max(jr.direct_email_sent_24h ?? 0, directEmailSent24h);
      emailFailed24h = jr.email_failed_24h ?? 0;
      emailDeadLetter24h = jr.email_dead_letter_24h ?? 0;
      jobsPending = jr.pending_count ?? 0;
      jobsFailed = jr.failed_count ?? 0;
      jobsDeadLetter = jr.dead_letter_count ?? 0;
      jobsOverdue = jr.overdue_count ?? 0;
      lastJobCompletedAt = jr.last_completed_at
        ? jr.last_completed_at.toISOString()
        : null;
    }

    const wr = webhooksRes?.rows[0];
    if (wr) {
      webhookPending24h = wr.pending_24h ?? 0;
      webhookFailed24h = wr.failed_24h ?? 0;
      webhookDeadLetter24h = wr.dead_letter_24h ?? 0;
    }

    billingEvents24h = billingRes?.rows[0]?.events_24h ?? 0;
  }

  return deriveSentinelWatchdogSnapshot({
    emailConfigured: isEmailDeliveryConfigured(env),
    usingResendApi: resolveResendApiConfig(env) !== null,
    isProduction: env.NODE_ENV === "production",
    emailSent24h,
    emailFailed24h,
    emailDeadLetter24h,
    emailDailyQuota,
    storageHealthy,
    activeStorageBytes,
    storageQuotaBytes,
    unpurgedExpiredOrBurned,
    dbHealthy,
    dbLatencyMs,
    poolTotal: pool.totalCount,
    poolIdle: pool.idleCount,
    poolWaiting: pool.waitingCount,
    poolMax,
    jobsPending,
    jobsFailed,
    jobsDeadLetter,
    jobsOverdue,
    lastJobCompletedAt,
    webhookPending24h,
    webhookFailed24h,
    webhookDeadLetter24h,
    billingEvents24h,
  });
}

/**
 * Evaluates health & quota watchdogs and enqueues deduplicated alerts for any
 * warning, degraded, or critical checks. Sends a single warning email at 80%
 * email quota, while suppressing outbound email alerts once the email watchdog
 * itself becomes degraded/critical to avoid cascading retry loops.
 */
export async function runSentinelWatchdogs(
  env: Record<string, string | undefined> = process.env,
): Promise<{
  readonly snapshot: SentinelHealthSnapshot;
  readonly alertsEnqueued: number;
}> {
  const snapshot = await collectSentinelHealthSnapshot(env);
  const emailCheck = snapshot.checks.find((c) => c.id === "email_quota");
  const emailImpaired =
    emailCheck?.status === "degraded" || emailCheck?.status === "critical";
  const webhookConfigured = isSentinelWebhookConfigured(env);

  let alertsEnqueued = 0;

  for (const check of snapshot.checks) {
    if (
      check.status !== "warning" &&
      check.status !== "degraded" &&
      check.status !== "critical"
    ) {
      continue;
    }

    // Avoid warning noise in local dev when outbound email transport is intentionally unconfigured.
    if (
      check.id === "email_quota" &&
      check.status === "warning" &&
      check.metrics.configured === false
    ) {
      continue;
    }

    const cooldownMinutes = check.status === "warning" ? 180 : 60;
    const severity = severityForWatchdogStatus(check.status);
    const consoleRes = await enqueueSentinelAlert({
      dedupeKey: `watchdog:console:${check.id}:${check.status}`,
      channel: "console",
      severity,
      ruleKey: null,
      cooldownMinutes,
      payload: {
        summary: `[${check.name}] ${check.summary}`,
        extra: {
          watchdog_id: check.id,
          status: check.status,
        },
      },
    });
    if (consoleRes.enqueued) alertsEnqueued += 1;

    const canEmailForCheck =
      !emailImpaired &&
      (check.id !== "email_quota" || check.status === "warning");

    if (canEmailForCheck) {
      const emailRes = await enqueueSentinelAlert({
        dedupeKey: `watchdog:email:${check.id}:${check.status}`,
        channel: "email",
        severity,
        ruleKey: null,
        cooldownMinutes,
        payload: {
          summary: `[${check.name}] ${check.summary}`,
          extra: {
            watchdog_id: check.id,
            status: check.status,
          },
        },
      });
      if (emailRes.enqueued) alertsEnqueued += 1;
    }

    // Out-of-band webhook paging remains active even when email_quota is impaired
    if (webhookConfigured) {
      const webhookRes = await enqueueSentinelAlert({
        dedupeKey: `watchdog:webhook:${check.id}:${check.status}`,
        channel: "webhook",
        severity,
        ruleKey: null,
        cooldownMinutes,
        payload: {
          summary: `[${check.name}] ${check.summary}`,
          extra: {
            watchdog_id: check.id,
            status: check.status,
          },
        },
      });
      if (webhookRes.enqueued) alertsEnqueued += 1;
    }
  }

  return { snapshot, alertsEnqueued };
}

export type SentinelSweepResult =
  | {
      readonly skippedDueToLock: true;
      readonly expiredContainments: 0;
      readonly alertsEnqueued: 0;
      readonly baselines: null;
      readonly pruned: null;
      readonly dispatch: null;
      readonly snapshot: null;
    }
  | {
      readonly skippedDueToLock: false;
      readonly expiredContainments: number;
      readonly alertsEnqueued: number;
      readonly baselines: { readonly cohortsUpdated: number; readonly usersUpdated: number };
      readonly pruned: { readonly eventsPruned: number; readonly bucketsPruned: number };
      readonly dispatch: SentinelAlertDispatchSummary;
      readonly snapshot: SentinelHealthSnapshot;
    };

/**
 * Concurrency-safe Sentinel sweep guarded by a PostgreSQL advisory lock:
 * expires elapsed containments, rolls up cohort/account baselines, prunes old
 * telemetry, runs health/quota watchdogs, and dispatches pending outbox alerts
 * without racing on simultaneous invocations.
 */
export async function runSentinelSweep(
  env: Record<string, string | undefined> = process.env,
): Promise<SentinelSweepResult> {
  const locked = await withSentinelSweepLock(async () => {
    const expiredContainments = await expireElapsedContainments().catch(() => 0);
    const baselines = await rollupSentinelBaselines(env).catch(() => ({
      cohortsUpdated: 0,
      usersUpdated: 0,
    }));
    const pruned = await pruneOldSentinelTelemetry().catch(() => ({
      eventsPruned: 0,
      bucketsPruned: 0,
    }));
    await pruneOldSentinelHistory().catch(() => ({
      alertsPruned: 0,
      containmentsPruned: 0,
    }));

    let snapshot: SentinelHealthSnapshot;
    let alertsEnqueued = 0;
    try {
      const wd = await runSentinelWatchdogs(env);
      snapshot = wd.snapshot;
      alertsEnqueued = wd.alertsEnqueued;
    } catch {
      snapshot = await collectSentinelHealthSnapshot(env);
    }

    const emailCheck = snapshot.checks.find((c) => c.id === "email_quota");
    const emailImpaired =
      emailCheck?.status === "degraded" || emailCheck?.status === "critical";

    const dispatch = await dispatchPendingSentinelAlerts({
      env,
      emailImpaired,
    }).catch(() => ({
      claimed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      degradedEmail: emailImpaired,
    }));

    return {
      expiredContainments,
      alertsEnqueued,
      baselines,
      pruned,
      dispatch,
      snapshot,
    };
  });

  if (!locked.acquired) {
    return {
      skippedDueToLock: true,
      expiredContainments: 0,
      alertsEnqueued: 0,
      baselines: null,
      pruned: null,
      dispatch: null,
      snapshot: null,
    };
  }

  return {
    skippedDueToLock: false,
    ...locked.result,
  };
}
