import { query } from "@/lib/db";
import { resolveEffectivePlanTier, type PlanTier } from "@/lib/entitlements/plans";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import {
  upsertSentinelBaselinesBatch,
  type BatchSentinelBaselineInput,
} from "@/lib/sentinel/repository";
import type { SentinelMaturityBand } from "@/lib/sentinel/types";

export const SENTINEL_EVENTS_RETENTION_DAYS = 14;
export const SENTINEL_BUCKETS_RETENTION_DAYS = 30;
export const SENTINEL_PRUNE_BATCH_LIMIT = 5000;

export function classifyAccountMaturityBand(
  createdAt: Date,
  nowMs: number = Date.now(),
): SentinelMaturityBand {
  const ageDays = Math.max(0, (nowMs - createdAt.getTime()) / 86_400_000);
  if (ageDays < 7) return "new";
  if (ageDays <= 30) return "warming";
  return "established";
}

interface UserBucketStatRow {
  user_id: string;
  email: string;
  email_verified_at: Date | null;
  plan_tier: string;
  plan_override_tier?: string | null;
  plan_override_expires_at?: Date | string | null;
  user_created_at: Date;
  signal_type: string;
  sample_count: number;
  mean_val: number;
  stddev_val: number;
  p95_val: number;
  p99_val: number;
}

function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? 0;
}

function computeStats(values: readonly number[]): {
  mean: number;
  stddev: number;
  p95: number;
  p99: number;
} {
  if (values.length === 0) {
    return { mean: 0, stddev: 0, p95: 0, p99: 0 };
  }
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / values.length;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    mean,
    stddev: Math.sqrt(Math.max(0, variance)),
    p95: percentileSorted(sorted, 95),
    p99: percentileSorted(sorted, 99),
  };
}

/**
 * Aggregates 7-day 60-minute buckets into per-account and cohort (`plan_tier` x `maturity_band`)
 * baselines while strictly excluding verified `OPERATOR_EMAILS` accounts.
 */
export async function rollupSentinelBaselines(
  env: Record<string, string | undefined> = process.env,
): Promise<{
  readonly cohortsUpdated: number;
  readonly usersUpdated: number;
}> {
  const res = await query<UserBucketStatRow>(
    `SELECT
       u.id AS user_id,
       u.email,
       u.email_verified_at,
       u.plan_tier,
       u.plan_override_tier,
       u.plan_override_expires_at,
       u.created_at AS user_created_at,
       b.signal_type,
       COUNT(*)::int AS sample_count,
       AVG(b.event_count)::double precision AS mean_val,
       COALESCE(STDDEV_POP(b.event_count), 0)::double precision AS stddev_val,
       PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY b.event_count)::double precision AS p95_val,
       PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY b.event_count)::double precision AS p99_val
     FROM sentinel_telemetry_buckets b
     JOIN users u
       ON u.id = CASE
         WHEN b.scope_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         THEN b.scope_key::uuid
         ELSE NULL
       END
     WHERE b.scope_type = 'user'
       AND b.window_minutes = 60
       AND b.bucket_start >= NOW() - INTERVAL '7 days'
     GROUP BY u.id, u.email, u.email_verified_at, u.plan_tier, u.plan_override_tier, u.plan_override_expires_at, u.created_at, b.signal_type`,
  );

  const cohortAccumulator = new Map<
    string,
    {
      planTier: PlanTier;
      maturityBand: SentinelMaturityBand;
      signalType: string;
      values: number[];
    }
  >();

  const userBaselines: BatchSentinelBaselineInput[] = [];
  const nowMs = Date.now();
  for (const row of res.rows) {
    if (row.email_verified_at && isOperatorEmail(row.email, env)) {
      continue;
    }

    const planTier = resolveEffectivePlanTier(
      row.plan_tier,
      row.plan_override_tier,
      row.plan_override_expires_at,
      nowMs,
    );
    const maturityBand = classifyAccountMaturityBand(
      row.user_created_at instanceof Date
        ? row.user_created_at
        : new Date(row.user_created_at),
      nowMs,
    );

    userBaselines.push({
      scopeType: "user",
      scopeKey: row.user_id,
      metricKey: row.signal_type,
      windowMinutes: 60,
      planTier,
      maturityBand,
      sampleCount: row.sample_count,
      meanValue: Math.max(0, Number(row.mean_val)),
      stddevValue: Math.max(0, Number(row.stddev_val)),
      p95Value: Math.max(0, Number(row.p95_val)),
      p99Value: Math.max(0, Number(row.p99_val)),
    });

    const cohortKey = `cohort:${planTier}:${maturityBand}:${row.signal_type}`;
    const existing = cohortAccumulator.get(cohortKey) ?? {
      planTier,
      maturityBand,
      signalType: row.signal_type,
      values: [],
    };
    existing.values.push(Math.max(0, Number(row.mean_val)));
    cohortAccumulator.set(cohortKey, existing);
  }

  const cohortBaselines: BatchSentinelBaselineInput[] = [];
  for (const bucket of cohortAccumulator.values()) {
    const stats = computeStats(bucket.values);
    const scopeKey = `cohort:${bucket.planTier}:${bucket.maturityBand}`;
    cohortBaselines.push({
      scopeType: "cohort",
      scopeKey,
      metricKey: bucket.signalType,
      windowMinutes: 60,
      planTier: bucket.planTier,
      maturityBand: bucket.maturityBand,
      sampleCount: bucket.values.length,
      meanValue: stats.mean,
      stddevValue: stats.stddev,
      p95Value: stats.p95,
      p99Value: stats.p99,
    });
  }

  const usersUpdated = await upsertSentinelBaselinesBatch(userBaselines);
  const cohortsUpdated = await upsertSentinelBaselinesBatch(cohortBaselines);

  return { cohortsUpdated, usersUpdated };
}

/**
 * Deletes expired Sentinel telemetry events (>14d) and rollup buckets (>30d)
 * in bounded batches to keep database footprint predictable.
 */
export async function pruneOldSentinelTelemetry(): Promise<{
  readonly eventsPruned: number;
  readonly bucketsPruned: number;
}> {
  const eventsRes = await query<{ id: string }>(
    `WITH expired AS (
       SELECT id
       FROM sentinel_telemetry_events
       WHERE created_at < NOW() - make_interval(days => $1)
       ORDER BY created_at ASC
       LIMIT $2
     )
     DELETE FROM sentinel_telemetry_events e
     USING expired ex
     WHERE e.id = ex.id
     RETURNING e.id`,
    [SENTINEL_EVENTS_RETENTION_DAYS, SENTINEL_PRUNE_BATCH_LIMIT],
  );

  const bucketsRes = await query<{ id: string }>(
    `WITH expired AS (
       SELECT id
       FROM sentinel_telemetry_buckets
       WHERE bucket_start < NOW() - make_interval(days => $1)
       ORDER BY bucket_start ASC
       LIMIT $2
     )
     DELETE FROM sentinel_telemetry_buckets b
     USING expired ex
     WHERE b.id = ex.id
     RETURNING b.id`,
    [SENTINEL_BUCKETS_RETENTION_DAYS, SENTINEL_PRUNE_BATCH_LIMIT],
  );

  return {
    eventsPruned: eventsRes.rowCount ?? eventsRes.rows.length,
    bucketsPruned: bucketsRes.rowCount ?? bucketsRes.rows.length,
  };
}

/**
 * Prunes settled Sentinel alert outbox entries and historical expired/lifted
 * containments older than 30 days in bounded batches.
 */
export async function pruneOldSentinelHistory(): Promise<{
  readonly alertsPruned: number;
  readonly containmentsPruned: number;
}> {
  const alertsRes = await query<{ id: string }>(
    `WITH expired AS (
       SELECT id
       FROM sentinel_alert_outbox
       WHERE status IN ('sent', 'suppressed', 'failed')
         AND created_at < NOW() - make_interval(days => $1)
       ORDER BY created_at ASC
       LIMIT $2
     )
     DELETE FROM sentinel_alert_outbox a
     USING expired ex
     WHERE a.id = ex.id
     RETURNING a.id`,
    [SENTINEL_BUCKETS_RETENTION_DAYS, SENTINEL_PRUNE_BATCH_LIMIT],
  );

  const containmentsRes = await query<{ id: string }>(
    `WITH expired AS (
       SELECT id
       FROM sentinel_containments
       WHERE state IN ('expired', 'lifted')
         AND updated_at < NOW() - make_interval(days => $1)
       ORDER BY updated_at ASC
       LIMIT $2
     )
     DELETE FROM sentinel_containments c
     USING expired ex
     WHERE c.id = ex.id
     RETURNING c.id`,
    [SENTINEL_BUCKETS_RETENTION_DAYS, SENTINEL_PRUNE_BATCH_LIMIT],
  );

  return {
    alertsPruned: alertsRes.rowCount ?? alertsRes.rows.length,
    containmentsPruned:
      containmentsRes.rowCount ?? containmentsRes.rows.length,
  };
}
