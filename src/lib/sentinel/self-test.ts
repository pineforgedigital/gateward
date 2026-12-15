import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import {
  getPool,
  query,
  resolveDatabasePoolMax,
  withTransaction,
} from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { resolveResendApiConfig } from "@/lib/email/mailer";
import { parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import {
  dispatchPendingSentinelAlerts,
  isSentinelWebhookConfigured,
} from "@/lib/sentinel/alerts";
import { enqueueSentinelAlert } from "@/lib/sentinel/repository";
import {
  collectSentinelHealthSnapshot,
  DEFAULT_STORAGE_QUOTA_BYTES,
} from "@/lib/sentinel/watchdogs";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";
import { checkDefaultStorageHealth } from "@/lib/storage/s3";

export const WORKER_STALE_WARN_MINUTES = 30;

export type SentinelSelfTestCheckStatus = "pass" | "warn" | "fail";

export type SentinelSelfTestCheckId =
  | "database_schema"
  | "storage_probe"
  | "worker_heartbeat"
  | "watchdogs_rules"
  | "alert_drill"
  | "env_posture";

export interface SentinelSelfTestCheck {
  readonly id: SentinelSelfTestCheckId;
  readonly name: string;
  readonly status: SentinelSelfTestCheckStatus;
  readonly summary: string;
  readonly details: Readonly<Record<string, string | number | boolean | null>>;
}

export interface SentinelSelfTestReport {
  readonly overall_status: SentinelSelfTestCheckStatus;
  readonly checked_at: string;
  readonly duration_ms: number;
  readonly drill_alert_sent: boolean;
  readonly checks: readonly SentinelSelfTestCheck[];
}

export const sentinelSelfTestBodySchema = z.object({
  send_drill_alert: z.boolean().optional().default(true),
});

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? value : value.toFixed(1)} ${units[idx]}`;
}

export async function runSentinelSystemSelfTest(params: {
  operatorUserId: string;
  operatorEmail: string;
  ipHash: string;
  sendDrillAlert?: boolean;
  env?: Record<string, string | undefined>;
}): Promise<SentinelSelfTestReport> {
  const startedMs = Date.now();
  const env = params.env ?? process.env;
  const sendDrillAlert = params.sendDrillAlert ?? true;
  const checks: SentinelSelfTestCheck[] = [];

  // 1. Database connectivity & schema readiness
  let dbHealthy = false;
  let dbLatencyMs = 0;
  let missingCoreTables = 0;
  let missing0046Tables = 0;
  const poolMax = resolveDatabasePoolMax(env);
  const pool = getPool();

  try {
    const dbStart = Date.now();
    await query(`SELECT 1`);
    dbLatencyMs = Math.max(1, Date.now() - dbStart);
    dbHealthy = true;

    const regRes = await query<{
      rules_tbl: string | null;
      outbox_tbl: string | null;
      feedback_tbl: string | null;
      codes_tbl: string | null;
    }>(
      `SELECT
         to_regclass('public.sentinel_rule_configs')::text AS rules_tbl,
         to_regclass('public.sentinel_alert_outbox')::text AS outbox_tbl,
         to_regclass('public.beta_feedback_submissions')::text AS feedback_tbl,
         to_regclass('public.operator_access_codes')::text AS codes_tbl`,
    );
    const reg = regRes.rows[0];
    if (!reg?.rules_tbl || !reg?.outbox_tbl) {
      missingCoreTables += 1;
    }
    if (!reg?.feedback_tbl || !reg?.codes_tbl) {
      missing0046Tables += 1;
    }
  } catch {
    dbHealthy = false;
  }

  checks.push({
    id: "database_schema",
    name: "PostgreSQL & schema",
    status: !dbHealthy || missingCoreTables > 0
      ? "fail"
      : missing0046Tables > 0
        ? "warn"
        : "pass",
    summary: !dbHealthy
      ? "PostgreSQL connectivity check failed."
      : missingCoreTables > 0
        ? "Core Sentinel tables are missing; run database migrations."
        : missing0046Tables > 0
          ? `PostgreSQL responsive (${dbLatencyMs} ms), but migration 0046 (Feedback Inbox & Access Codes) is not applied yet.`
          : `PostgreSQL healthy (${dbLatencyMs} ms), pool ${Math.max(0, pool.totalCount - pool.idleCount)}/${poolMax} active, all Sentinel tables present.`,
    details: {
      db_healthy: dbHealthy,
      latency_ms: dbLatencyMs,
      pool_total: pool.totalCount,
      pool_idle: pool.idleCount,
      pool_waiting: pool.waitingCount,
      pool_max: poolMax,
      migration_0046_applied: missing0046Tables === 0,
    },
  });

  // 2. Object storage probe & active usage footprint
  const storageHealthy = await checkDefaultStorageHealth().catch(() => false);
  let activeStorageBytes = 0;
  try {
    const usageRes = await query<{ active_bytes: string }>(
      `SELECT (
         COALESCE((SELECT SUM(total_size_bytes) FROM transfers WHERE status IN ('pending', 'active') AND storage_purged_at IS NULL AND expires_at > NOW()), 0) +
         COALESCE((SELECT SUM(used_bytes) FROM exchange_rooms WHERE status = 'active' AND storage_purged_at IS NULL AND expires_at > NOW()), 0)
       )::text AS active_bytes`,
    );
    activeStorageBytes = Number(usageRes.rows[0]?.active_bytes ?? 0);
  } catch {
    activeStorageBytes = 0;
  }
  const storageRatio = activeStorageBytes / DEFAULT_STORAGE_QUOTA_BYTES;

  checks.push({
    id: "storage_probe",
    name: "Cloudflare R2 / S3 storage",
    status: !storageHealthy
      ? "fail"
      : storageRatio >= 0.8
        ? "warn"
        : "pass",
    summary: !storageHealthy
      ? "Object storage health probe failed."
      : storageRatio >= 0.8
        ? `Storage reachable, but active footprint (${formatBytesCompact(activeStorageBytes)}) is at ${Math.round(storageRatio * 100)}% of quota.`
        : `Object storage reachable; ${formatBytesCompact(activeStorageBytes)} active (${Math.round(storageRatio * 100)}% of ${formatBytesCompact(DEFAULT_STORAGE_QUOTA_BYTES)} cap).`,
    details: {
      storage_healthy: storageHealthy,
      active_storage_bytes: activeStorageBytes,
      quota_bytes: DEFAULT_STORAGE_QUOTA_BYTES,
    },
  });

  // 3. Background worker heartbeat (reaper.sweep & sentinel.sweep)
  let lastReaperAt: string | null = null;
  let lastSentinelAt: string | null = null;
  let deadLetterJobs = 0;
  let pendingJobs = 0;
  let workerQueryOk = false;

  try {
    const [sweepsRes, queueRes] = await Promise.all([
      query<{
        last_reaper: Date | null;
        last_sentinel: Date | null;
      }>(
        `SELECT
           MAX(completed_at) FILTER (WHERE job_type = 'reaper.sweep' AND status = 'completed') AS last_reaper,
           MAX(completed_at) FILTER (WHERE job_type = 'sentinel.sweep' AND status = 'completed') AS last_sentinel
         FROM background_jobs
         WHERE job_type IN ('reaper.sweep', 'sentinel.sweep')`,
      ),
      query<{
        pending_count: number;
        dead_letter_count: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
           COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS dead_letter_count
         FROM background_jobs`,
      ),
    ]);

    const sRow = sweepsRes.rows[0];
    const qRow = queueRes.rows[0];
    lastReaperAt = sRow?.last_reaper ? sRow.last_reaper.toISOString() : null;
    lastSentinelAt = sRow?.last_sentinel
      ? sRow.last_sentinel.toISOString()
      : null;
    pendingJobs = qRow?.pending_count ?? 0;
    deadLetterJobs = qRow?.dead_letter_count ?? 0;
    workerQueryOk = true;
  } catch {
    workerQueryOk = false;
  }

  const nowMs = Date.now();
  const staleCutoffMs = WORKER_STALE_WARN_MINUTES * 60_000;
  const reaperFresh =
    lastReaperAt !== null && nowMs - Date.parse(lastReaperAt) <= staleCutoffMs;
  const sentinelFresh =
    lastSentinelAt !== null &&
    nowMs - Date.parse(lastSentinelAt) <= staleCutoffMs;

  let workerStatus: SentinelSelfTestCheckStatus = "pass";
  let workerSummary =
    "Background worker active; recent reaper.sweep and sentinel.sweep runs recorded.";
  if (!workerQueryOk) {
    workerStatus = "fail";
    workerSummary = "Unable to inspect background_jobs worker heartbeat.";
  } else if (deadLetterJobs > 0 || !reaperFresh || !sentinelFresh) {
    workerStatus = "warn";
    if (!reaperFresh || !sentinelFresh) {
      workerSummary = `No recent worker sweep in the last ${WORKER_STALE_WARN_MINUTES}m (reaper: ${lastReaperAt ? "ok" : "none"}, sentinel: ${lastSentinelAt ? "ok" : "none"}). Check Railway worker service.`;
    } else {
      workerSummary = `${deadLetterJobs} dead-letter background job(s) present (${pendingJobs} pending).`;
    }
  }

  checks.push({
    id: "worker_heartbeat",
    name: "Worker & reaper heartbeat",
    status: workerStatus,
    summary: workerSummary,
    details: {
      last_reaper_at: lastReaperAt,
      last_sentinel_at: lastSentinelAt,
      pending_jobs: pendingJobs,
      dead_letter_jobs: deadLetterJobs,
    },
  });

  // 4. Watchdogs snapshot & Sentinel rule inventory
  const watchdogSnapshot = await collectSentinelHealthSnapshot(env);
  let ruleCounts = { off: 0, shadow: 0, enforce: 0, total: 0 };
  try {
    const rRes = await query<{
      off_count: number;
      shadow_count: number;
      enforce_count: number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE mode = 'off')::int AS off_count,
         COUNT(*) FILTER (WHERE mode = 'shadow')::int AS shadow_count,
         COUNT(*) FILTER (WHERE mode = 'enforce')::int AS enforce_count
       FROM sentinel_rule_configs`,
    );
    const r = rRes.rows[0];
    const off = r?.off_count ?? 0;
    const shadow = r?.shadow_count ?? 0;
    const enforce = r?.enforce_count ?? 0;
    ruleCounts = { off, shadow, enforce, total: off + shadow + enforce };
  } catch {
    ruleCounts = { off: 0, shadow: 0, enforce: 0, total: 0 };
  }

  const watchdogStatus: SentinelSelfTestCheckStatus =
    ruleCounts.total === 0 || watchdogSnapshot.overallStatus === "critical"
      ? "fail"
      : watchdogSnapshot.overallStatus !== "healthy"
        ? "warn"
        : "pass";

  checks.push({
    id: "watchdogs_rules",
    name: "Watchdogs & threat rules",
    status: watchdogStatus,
    summary:
      ruleCounts.total === 0
        ? "No Sentinel rules found in sentinel_rule_configs."
        : `All ${watchdogSnapshot.checks.length} watchdogs evaluated (${watchdogSnapshot.overallStatus}); ${ruleCounts.total} rules loaded (${ruleCounts.enforce} enforce, ${ruleCounts.shadow} shadow, ${ruleCounts.off} off).`,
    details: {
      overall_watchdog: watchdogSnapshot.overallStatus,
      rules_total: ruleCounts.total,
      rules_enforce: ruleCounts.enforce,
      rules_shadow: ruleCounts.shadow,
      rules_off: ruleCounts.off,
    },
  });

  // 5. Real alert outbox drill
  const operatorEmails = Array.from(parseOperatorEmailAllowlist(env.OPERATOR_EMAILS));
  const emailConfigured = isEmailDeliveryConfigured(env);
  const webhookConfigured = isSentinelWebhookConfigured(env);

  let drillStatus: SentinelSelfTestCheckStatus = "pass";
  let drillSummary =
    "Dry run complete (live drill email skipped by operator toggle).";
  let drillSent = 0;
  let drillRetried = 0;
  let drillFailed = 0;

  if (sendDrillAlert) {
    if (operatorEmails.length === 0 || !emailConfigured) {
      drillStatus = operatorEmails.length === 0 ? "fail" : "warn";
      drillSummary =
        operatorEmails.length === 0
          ? "OPERATOR_EMAILS is empty; Sentinel cannot email alerts to any operator."
          : "Email provider (RESEND_API_KEY / SMTP) is not configured for alert drill.";
    } else {
      const drillId = randomUUID().slice(0, 8);
      try {
        await enqueueSentinelAlert({
          dedupeKey: `self_test:email:${drillId}`,
          channel: "email",
          severity: "info",
          ruleKey: null,
          cooldownMinutes: 1,
          payload: {
            summary: `[DRILL #${drillId}] Sentinel alert outbox verification passed`,
            extra: {
              drill_id: drillId,
              initiated_by: params.operatorEmail,
            },
          },
        });
        if (webhookConfigured) {
          await enqueueSentinelAlert({
            dedupeKey: `self_test:webhook:${drillId}`,
            channel: "webhook",
            severity: "info",
            ruleKey: null,
            cooldownMinutes: 1,
            payload: {
              summary: `[DRILL #${drillId}] Sentinel webhook verification`,
              extra: { drill_id: drillId },
            },
          });
        }

        const dispatch = await dispatchPendingSentinelAlerts({
          limit: 10,
          env,
        });
        drillSent = dispatch.sent;
        drillRetried = dispatch.retried;
        drillFailed = dispatch.failed;

        if (dispatch.sent > 0 && dispatch.failed === 0 && dispatch.retried === 0) {
          drillStatus = "pass";
          drillSummary = `Dispatched real outbox drill #${drillId} cleanly (${dispatch.sent} sent to ${operatorEmails.join(", ")}${webhookConfigured ? " + webhook" : ""}).`;
        } else if (dispatch.retried > 0 && dispatch.failed === 0) {
          drillStatus = "warn";
          drillSummary = `Alert drill #${drillId} queued for retry (${dispatch.sent} sent, ${dispatch.retried} retrying). Check email provider limits.`;
        } else {
          drillStatus = "fail";
          drillSummary = `Alert drill #${drillId} failed (${dispatch.sent} sent, ${dispatch.retried} retrying, ${dispatch.failed} failed).`;
        }
      } catch {
        drillStatus = "fail";
        drillSummary = "Failed to enqueue or dispatch Sentinel alert drill.";
      }
    }
  }

  checks.push({
    id: "alert_drill",
    name: "Alert outbox & email drill",
    status: drillStatus,
    summary: drillSummary,
    details: {
      operator_email_count: operatorEmails.length,
      email_configured: emailConfigured,
      webhook_configured: webhookConfigured,
      sent: drillSent,
      retried: drillRetried,
      failed: drillFailed,
    },
  });

  // 6. Production environment posture (booleans only, zero secrets leaked)
  const hasReceiptKey = Boolean(env.RECEIPT_SIGNING_PRIVATE_KEY?.trim());
  const resendCfg = resolveResendApiConfig(env);
  const openBetaActive = isFreeOpenBetaEnabled(env);
  const envWarnCount =
    (operatorEmails.length === 0 ? 1 : 0) +
    (!emailConfigured ? 1 : 0) +
    (!hasReceiptKey ? 1 : 0);

  checks.push({
    id: "env_posture",
    name: "Production environment posture",
    status: operatorEmails.length === 0 ? "fail" : envWarnCount > 0 ? "warn" : "pass",
    summary:
      operatorEmails.length === 0
        ? "OPERATOR_EMAILS is unset."
        : envWarnCount > 0
          ? `Environment mostly ready (${operatorEmails.length} operator email(s), ${openBetaActive ? "Free Open Beta" : "Billing mode"}), but receipt signing key or email provider is unset.`
          : `All critical production settings verified (${operatorEmails.length} operator(s), ${resendCfg ? "Resend HTTPS API" : "SMTP"}, receipt key set, ${openBetaActive ? "Free Open Beta" : "Billing active"}).`,
    details: {
      operator_count: operatorEmails.length,
      resend_api_active: Boolean(resendCfg),
      receipt_key_configured: hasReceiptKey,
      open_beta_mode: openBetaActive,
      webhook_alerting: webhookConfigured,
    },
  });

  let overallStatus: SentinelSelfTestCheckStatus = "pass";
  let warnCount = 0;
  let failCount = 0;
  for (const check of checks) {
    if (check.status === "fail") {
      failCount += 1;
      overallStatus = "fail";
    } else if (check.status === "warn") {
      warnCount += 1;
      if (overallStatus !== "fail") {
        overallStatus = "warn";
      }
    }
  }

  try {
    await withTransaction(async (client) => {
      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: params.operatorUserId,
        actorUserId: params.operatorUserId,
        eventType: "operator.settings_updated",
        metadata: {
          action: "sentinel_self_test",
          overall_status: overallStatus,
          send_drill_alert: sendDrillAlert,
          warn_checks: warnCount,
          failed_checks: failCount,
        },
        ipHash: params.ipHash,
      });
    });
  } catch {
    // Non-fatal if DB unavailable during degraded drill reporting
  }

  return {
    overall_status: overallStatus,
    checked_at: new Date().toISOString(),
    duration_ms: Math.max(1, Date.now() - startedMs),
    drill_alert_sent: sendDrillAlert && drillSent > 0,
    checks,
  };
}
