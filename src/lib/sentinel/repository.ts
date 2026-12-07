import type { PoolClient } from "pg";
import { getPool, query, withTransaction } from "@/lib/db";
import type { PlanTier } from "@/lib/entitlements/plans";
import {
  isSentinelExcludedActor,
  isSentinelExcludedUserId,
  type SentinelActorContext,
} from "@/lib/sentinel/operator-blindness";
import {
  computeBucketStart,
  createContainmentInputSchema,
  DEFAULT_SENTINEL_BUCKET_WINDOWS,
  maskSentinelAlertPayload,
  sanitizeSentinelMetadata,
  sentinelBaselineInputSchema,
  sentinelRuleUpdateSchema,
  type SentinelAlertChannel,
  type SentinelAlertMaskInput,
  type SentinelAlertOutboxRecord,
  type SentinelAlertStatus,
  type SentinelBaseline,
  type SentinelBaselineScopeType,
  type SentinelBucketScopeType,
  type SentinelContainment,
  type SentinelContainmentAction,
  type SentinelContainmentState,
  type SentinelContainmentTargetType,
  type SentinelMaturityBand,
  type SentinelMetadataMap,
  type SentinelRuleConfig,
  type SentinelRuleDomain,
  type SentinelRuleMode,
  type SentinelSeverity,
  type SentinelSignalType,
  type SentinelTriageStatus,
  type SentinelWindowMinutes,
} from "@/lib/sentinel/types";

interface RuleRow {
  rule_key: string;
  display_name: string;
  description: string;
  domain: SentinelRuleDomain;
  mode: SentinelRuleMode;
  weight: number;
  window_minutes: number;
  threshold_count: number;
  containment_action: SentinelContainmentAction;
  containment_ttl_minutes: number;
  cooldown_minutes: number;
  updated_by_user_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface BaselineRow {
  id: string;
  scope_type: SentinelBaselineScopeType;
  scope_key: string;
  metric_key: string;
  window_minutes: number;
  plan_tier: PlanTier | null;
  maturity_band: SentinelMaturityBand | null;
  sample_count: number;
  mean_value: number;
  stddev_value: number;
  p95_value: number;
  p99_value: number;
  last_computed_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ContainmentRow {
  id: string;
  target_type: SentinelContainmentTargetType;
  target_id: string;
  action_type: SentinelContainmentAction;
  rule_key: string;
  state: SentinelContainmentState;
  risk_score: number;
  reason_code: string;
  metadata_json: SentinelMetadataMap | null;
  starts_at: Date | string;
  expires_at: Date | string;
  lifted_at: Date | string | null;
  lifted_by_user_id: string | null;
  lift_reason: string | null;
  triage_status?: SentinelTriageStatus;
  triaged_at?: Date | string | null;
  triaged_by_user_id?: string | null;
  triage_note?: string | null;
  suppress_until?: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface AlertOutboxRow {
  id: string;
  dedupe_key: string;
  channel: SentinelAlertChannel;
  severity: SentinelSeverity;
  rule_key: string | null;
  containment_id: string | null;
  status: SentinelAlertStatus;
  cooldown_until: Date | string;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date | string;
  sent_at: Date | string | null;
  last_error: string | null;
  payload_json: SentinelMetadataMap | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapRuleRow(row: RuleRow): SentinelRuleConfig {
  return {
    ruleKey: row.rule_key,
    displayName: row.display_name,
    description: row.description,
    domain: row.domain,
    mode: row.mode,
    weight: row.weight,
    windowMinutes: row.window_minutes as SentinelWindowMinutes,
    thresholdCount: row.threshold_count,
    containmentAction: row.containment_action,
    containmentTtlMinutes: row.containment_ttl_minutes,
    cooldownMinutes: row.cooldown_minutes,
    updatedByUserId: row.updated_by_user_id,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapBaselineRow(row: BaselineRow): SentinelBaseline {
  return {
    id: row.id,
    scopeType: row.scope_type,
    scopeKey: row.scope_key,
    metricKey: row.metric_key,
    windowMinutes: row.window_minutes as SentinelWindowMinutes,
    planTier: row.plan_tier,
    maturityBand: row.maturity_band,
    sampleCount: row.sample_count,
    meanValue: Number(row.mean_value),
    stddevValue: Number(row.stddev_value),
    p95Value: Number(row.p95_value),
    p99Value: Number(row.p99_value),
    lastComputedAt: toIso(row.last_computed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapContainmentRow(row: ContainmentRow): SentinelContainment {
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    actionType: row.action_type,
    ruleKey: row.rule_key,
    state: row.state,
    riskScore: row.risk_score,
    reasonCode: row.reason_code,
    metadata: sanitizeSentinelMetadata(row.metadata_json),
    startsAt: toIso(row.starts_at),
    expiresAt: toIso(row.expires_at),
    liftedAt: row.lifted_at ? toIso(row.lifted_at) : null,
    liftedByUserId: row.lifted_by_user_id,
    liftReason: row.lift_reason,
    triageStatus: row.triage_status ?? "unreviewed",
    triagedAt: row.triaged_at ? toIso(row.triaged_at) : null,
    triagedByUserId: row.triaged_by_user_id ?? null,
    triageNote: row.triage_note ?? null,
    suppressUntil: row.suppress_until ? toIso(row.suppress_until) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapAlertRow(row: AlertOutboxRow): SentinelAlertOutboxRecord {
  return {
    id: row.id,
    dedupeKey: row.dedupe_key,
    channel: row.channel,
    severity: row.severity,
    ruleKey: row.rule_key,
    containmentId: row.containment_id,
    status: row.status,
    cooldownUntil: toIso(row.cooldown_until),
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextAttemptAt: toIso(row.next_attempt_at),
    sentAt: row.sent_at ? toIso(row.sent_at) : null,
    lastError: row.last_error,
    payload: sanitizeSentinelMetadata(row.payload_json),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export interface RecordSentinelTelemetryInput {
  readonly signalType: SentinelSignalType | string;
  readonly severity?: SentinelSeverity;
  readonly actor?: SentinelActorContext;
  readonly orgId?: string | null;
  readonly ipHash?: string | null;
  readonly resourceId?: string | null;
  readonly routeKey: string;
  readonly statusCode?: number | null;
  readonly weightPoints?: number;
  readonly byteCount?: number;
  readonly metadata?: Readonly<Record<string, unknown>> | null;
  readonly bucketWindows?: readonly SentinelWindowMinutes[];
  readonly occurredAt?: Date;
}

export type RecordSentinelTelemetryResult =
  | { readonly recorded: true; readonly eventId: string }
  | { readonly recorded: false; readonly reason: "operator_excluded" };

interface BucketUpsertEntry {
  bucketStartIso: string;
  windowMinutes: SentinelWindowMinutes;
  scopeType: SentinelBucketScopeType;
  scopeKey: string;
  signalType: string;
  byteCount: number;
  riskPoints: number;
}

async function upsertBucketsBatch(
  client: PoolClient,
  entries: readonly BucketUpsertEntry[],
): Promise<void> {
  if (entries.length === 0) return;

  // Deterministic ordering prevents cross-transaction row-lock deadlocks;
  // place user/org/ip_hash/resource before singleton global rows.
  const ordered = [...entries].sort((a, b) => {
    const scopeRank = (s: SentinelBucketScopeType) =>
      s === "global" ? 1 : 0;
    const rankDiff = scopeRank(a.scopeType) - scopeRank(b.scopeType);
    if (rankDiff !== 0) return rankDiff;
    if (a.windowMinutes !== b.windowMinutes) {
      return a.windowMinutes - b.windowMinutes;
    }
    if (a.scopeType !== b.scopeType) {
      return a.scopeType.localeCompare(b.scopeType);
    }
    if (a.scopeKey !== b.scopeKey) {
      return a.scopeKey.localeCompare(b.scopeKey);
    }
    return a.bucketStartIso.localeCompare(b.bucketStartIso);
  });

  await client.query(
    `INSERT INTO sentinel_telemetry_buckets (
       bucket_start,
       window_minutes,
       scope_type,
       scope_key,
       signal_type,
       event_count,
       total_bytes,
       risk_points
     )
     SELECT
       u.bucket_start,
       u.window_minutes,
       u.scope_type,
       u.scope_key,
       u.signal_type,
       1,
       u.total_bytes,
       u.risk_points
     FROM UNNEST(
       $1::timestamptz[],
       $2::smallint[],
       $3::text[],
       $4::text[],
       $5::text[],
       $6::bigint[],
       $7::integer[]
     ) AS u(
       bucket_start,
       window_minutes,
       scope_type,
       scope_key,
       signal_type,
       total_bytes,
       risk_points
     )
     ON CONFLICT (bucket_start, window_minutes, scope_type, scope_key, signal_type)
     DO UPDATE SET
       event_count = sentinel_telemetry_buckets.event_count + 1,
       total_bytes = sentinel_telemetry_buckets.total_bytes + EXCLUDED.total_bytes,
       risk_points = sentinel_telemetry_buckets.risk_points + EXCLUDED.risk_points,
       updated_at = NOW()`,
    [
      ordered.map((e) => e.bucketStartIso),
      ordered.map((e) => e.windowMinutes),
      ordered.map((e) => e.scopeType),
      ordered.map((e) => e.scopeKey),
      ordered.map((e) => e.signalType),
      ordered.map((e) => e.byteCount),
      ordered.map((e) => e.riskPoints),
    ],
  );
}

/**
 * Records a metadata-only Sentinel telemetry event and updates aligned rollup buckets.
 * Verified operator accounts (`OPERATOR_EMAILS`) are completely excluded.
 */
export async function recordSentinelTelemetry(
  input: RecordSentinelTelemetryInput,
  env: Record<string, string | undefined> = process.env,
): Promise<RecordSentinelTelemetryResult> {
  if (input.actor && (await isSentinelExcludedActor(input.actor, env))) {
    return { recorded: false, reason: "operator_excluded" };
  }

  const occurredAt = input.occurredAt ?? new Date();
  const severity = input.severity ?? "info";
  const weightPoints = Math.max(0, Math.round(input.weightPoints ?? 0));
  const byteCount = Math.max(0, Math.round(input.byteCount ?? 0));
  const sanitizedMetadata = sanitizeSentinelMetadata(input.metadata);
  const windows =
    input.bucketWindows && input.bucketWindows.length > 0
      ? input.bucketWindows
      : DEFAULT_SENTINEL_BUCKET_WINDOWS;
  const actorUserId = input.actor?.userId?.trim() || null;
  const orgId = input.orgId?.trim() || null;
  const ipHash = input.ipHash?.trim() || null;
  const resourceId = input.resourceId?.trim() || null;

  const eventId = await withTransaction(async (client) => {
    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO sentinel_telemetry_events (
         signal_type,
         severity,
         actor_user_id,
         org_id,
         ip_hash,
         route_key,
         status_code,
         weight_points,
         metadata_json,
         created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
       RETURNING id`,
      [
        input.signalType,
        severity,
        actorUserId,
        orgId,
        ipHash,
        input.routeKey.slice(0, 120),
        input.statusCode ?? null,
        weightPoints,
        JSON.stringify(sanitizedMetadata),
        occurredAt.toISOString(),
      ],
    );

    const scopes: Array<{ scopeType: SentinelBucketScopeType; scopeKey: string }> =
      [{ scopeType: "global", scopeKey: "platform" }];
    if (actorUserId) scopes.push({ scopeType: "user", scopeKey: actorUserId });
    if (orgId) scopes.push({ scopeType: "org", scopeKey: orgId });
    if (ipHash) scopes.push({ scopeType: "ip_hash", scopeKey: ipHash });
    if (resourceId) scopes.push({ scopeType: "resource", scopeKey: resourceId });

    const bucketEntries: BucketUpsertEntry[] = [];
    for (const windowMinutes of windows) {
      const bucketStartIso = computeBucketStart(occurredAt, windowMinutes).toISOString();
      for (const scope of scopes) {
        bucketEntries.push({
          bucketStartIso,
          windowMinutes,
          scopeType: scope.scopeType,
          scopeKey: scope.scopeKey,
          signalType: input.signalType,
          byteCount,
          riskPoints: weightPoints,
        });
      }
    }
    await upsertBucketsBatch(client, bucketEntries);

    return insertRes.rows[0]?.id ?? "";
  });

  return { recorded: true, eventId };
}

export type UpsertSentinelBaselineResult =
  | { readonly updated: true; readonly baseline: SentinelBaseline }
  | { readonly updated: false; readonly reason: "operator_excluded" };

/**
 * Upserts a cohort, user, or org behavioral baseline. Verified operator user
 * baselines are skipped to enforce Complete Operator Blindness.
 */
export async function upsertSentinelBaseline(
  rawInput: {
    readonly scopeType: SentinelBaselineScopeType;
    readonly scopeKey: string;
    readonly metricKey: string;
    readonly windowMinutes: SentinelWindowMinutes;
    readonly planTier?: PlanTier | null;
    readonly maturityBand?: SentinelMaturityBand | null;
    readonly sampleCount: number;
    readonly meanValue: number;
    readonly stddevValue: number;
    readonly p95Value: number;
    readonly p99Value: number;
  },
  env: Record<string, string | undefined> = process.env,
): Promise<UpsertSentinelBaselineResult> {
  const input = sentinelBaselineInputSchema.parse(rawInput);

  if (
    input.scopeType === "user" &&
    (await isSentinelExcludedUserId(input.scopeKey, env))
  ) {
    return { updated: false, reason: "operator_excluded" };
  }

  const res = await query<BaselineRow>(
    `INSERT INTO sentinel_baselines (
       scope_type,
       scope_key,
       metric_key,
       window_minutes,
       plan_tier,
       maturity_band,
       sample_count,
       mean_value,
       stddev_value,
       p95_value,
       p99_value,
       last_computed_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
     ON CONFLICT (scope_type, scope_key, metric_key, window_minutes)
     DO UPDATE SET
       plan_tier = EXCLUDED.plan_tier,
       maturity_band = EXCLUDED.maturity_band,
       sample_count = EXCLUDED.sample_count,
       mean_value = EXCLUDED.mean_value,
       stddev_value = EXCLUDED.stddev_value,
       p95_value = EXCLUDED.p95_value,
       p99_value = EXCLUDED.p99_value,
       last_computed_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [
      input.scopeType,
      input.scopeKey,
      input.metricKey,
      input.windowMinutes,
      input.planTier ?? null,
      input.maturityBand ?? null,
      input.sampleCount,
      input.meanValue,
      input.stddevValue,
      input.p95Value,
      input.p99Value,
    ],
  );

  return { updated: true, baseline: mapBaselineRow(res.rows[0]!) };
}

export interface BatchSentinelBaselineInput {
  readonly scopeType: SentinelBaselineScopeType;
  readonly scopeKey: string;
  readonly metricKey: string;
  readonly windowMinutes: SentinelWindowMinutes;
  readonly planTier?: PlanTier | null;
  readonly maturityBand?: SentinelMaturityBand | null;
  readonly sampleCount: number;
  readonly meanValue: number;
  readonly stddevValue: number;
  readonly p95Value: number;
  readonly p99Value: number;
}

/**
 * Batch-upserts pre-validated behavioral baselines using `UNNEST` (chunks of 200)
 * to eliminate sequential sweep N+1 round-trips. Caller must pre-exclude operators.
 */
export async function upsertSentinelBaselinesBatch(
  items: readonly BatchSentinelBaselineInput[],
): Promise<number> {
  if (items.length === 0) return 0;

  let updated = 0;
  const CHUNK_SIZE = 200;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE).map((raw) => sentinelBaselineInputSchema.parse(raw));
    const res = await query<{ id: string }>(
      `INSERT INTO sentinel_baselines (
         scope_type,
         scope_key,
         metric_key,
         window_minutes,
         plan_tier,
         maturity_band,
         sample_count,
         mean_value,
         stddev_value,
         p95_value,
         p99_value,
         last_computed_at
       )
       SELECT
         u.scope_type,
         u.scope_key,
         u.metric_key,
         u.window_minutes,
         u.plan_tier,
         u.maturity_band,
         u.sample_count,
         u.mean_value,
         u.stddev_value,
         u.p95_value,
         u.p99_value,
         NOW()
       FROM UNNEST(
         $1::text[],
         $2::text[],
         $3::text[],
         $4::smallint[],
         $5::text[],
         $6::text[],
         $7::integer[],
         $8::double precision[],
         $9::double precision[],
         $10::double precision[],
         $11::double precision[]
       ) AS u(
         scope_type,
         scope_key,
         metric_key,
         window_minutes,
         plan_tier,
         maturity_band,
         sample_count,
         mean_value,
         stddev_value,
         p95_value,
         p99_value
       )
       ON CONFLICT (scope_type, scope_key, metric_key, window_minutes)
       DO UPDATE SET
         plan_tier = EXCLUDED.plan_tier,
         maturity_band = EXCLUDED.maturity_band,
         sample_count = EXCLUDED.sample_count,
         mean_value = EXCLUDED.mean_value,
         stddev_value = EXCLUDED.stddev_value,
         p95_value = EXCLUDED.p95_value,
         p99_value = EXCLUDED.p99_value,
         last_computed_at = NOW(),
         updated_at = NOW()
       RETURNING id`,
      [
        chunk.map((item) => item.scopeType),
        chunk.map((item) => item.scopeKey),
        chunk.map((item) => item.metricKey),
        chunk.map((item) => item.windowMinutes),
        chunk.map((item) => item.planTier ?? null),
        chunk.map((item) => item.maturityBand ?? null),
        chunk.map((item) => item.sampleCount),
        chunk.map((item) => item.meanValue),
        chunk.map((item) => item.stddevValue),
        chunk.map((item) => item.p95Value),
        chunk.map((item) => item.p99Value),
      ],
    );
    updated += res.rowCount ?? res.rows.length;
  }

  return updated;
}

export async function getSentinelBaseline(params: {
  readonly scopeType: SentinelBaselineScopeType;
  readonly scopeKey: string;
  readonly metricKey: string;
  readonly windowMinutes: SentinelWindowMinutes;
}): Promise<SentinelBaseline | null> {
  const res = await query<BaselineRow>(
    `SELECT *
     FROM sentinel_baselines
     WHERE scope_type = $1
       AND scope_key = $2
       AND metric_key = $3
       AND window_minutes = $4
     LIMIT 1`,
    [
      params.scopeType,
      params.scopeKey,
      params.metricKey,
      params.windowMinutes,
    ],
  );
  const row = res.rows[0];
  return row ? mapBaselineRow(row) : null;
}

export type CreateContainmentResult =
  | { readonly created: true; readonly containment: SentinelContainment }
  | { readonly created: false; readonly reason: "operator_excluded" };

/**
 * Creates a strictly time-boxed, reversible Sentinel containment (`5m`–`24h`).
 * Never suspends users permanently or deletes resources, and never targets verified operators.
 */
export async function createTimeBoxedContainment(
  rawInput: {
    readonly targetType: SentinelContainmentTargetType;
    readonly targetId: string;
    readonly actionType: SentinelContainmentAction;
    readonly ruleKey: string;
    readonly ttlMinutes: number;
    readonly riskScore: number;
    readonly reasonCode: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly actor?: SentinelActorContext;
  },
  env: Record<string, string | undefined> = process.env,
): Promise<CreateContainmentResult> {
  const parsed = createContainmentInputSchema.parse(rawInput);

  if (rawInput.actor && (await isSentinelExcludedActor(rawInput.actor, env))) {
    return { created: false, reason: "operator_excluded" };
  }
  if (
    parsed.targetType === "user" &&
    (await isSentinelExcludedUserId(parsed.targetId, env))
  ) {
    return { created: false, reason: "operator_excluded" };
  }

  const sanitizedMeta = sanitizeSentinelMetadata(parsed.metadata);
  const res = await query<ContainmentRow>(
    `INSERT INTO sentinel_containments (
       target_type,
       target_id,
       action_type,
       rule_key,
       state,
       risk_score,
       reason_code,
       metadata_json,
       starts_at,
       expires_at
     )
     VALUES (
       $1,
       $2,
       $3,
       $4,
       'active',
       $5,
       $6,
       $7::jsonb,
       NOW(),
       NOW() + make_interval(mins => $8)
     )
     RETURNING *`,
    [
      parsed.targetType,
      parsed.targetId,
      parsed.actionType,
      parsed.ruleKey,
      parsed.riskScore,
      parsed.reasonCode,
      JSON.stringify(sanitizedMeta),
      parsed.ttlMinutes,
    ],
  );

  return { created: true, containment: mapContainmentRow(res.rows[0]!) };
}

export type ApplyContainmentAtomicResult =
  | { readonly outcome: "operator_excluded" }
  | { readonly outcome: "reused"; readonly containment: SentinelContainment }
  | {
      readonly outcome: "suppressed_false_positive";
      readonly suppressUntil: string;
    }
  | { readonly outcome: "circuit_breaker_open"; readonly activeContainments: number }
  | { readonly outcome: "created"; readonly containment: SentinelContainment };

/**
 * Atomically deduplicates, checks the global active circuit-breaker cap, and
 * creates a reversible time-boxed containment inside a single advisory-locked transaction.
 */
export async function applyTimeBoxedContainmentAtomic(
  rawInput: {
    readonly targetType: SentinelContainmentTargetType;
    readonly targetId: string;
    readonly actionType: SentinelContainmentAction;
    readonly ruleKey: string;
    readonly ttlMinutes: number;
    readonly riskScore: number;
    readonly reasonCode: string;
    readonly maxActiveGlobal: number;
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly actor?: SentinelActorContext;
  },
  env: Record<string, string | undefined> = process.env,
): Promise<ApplyContainmentAtomicResult> {
  const parsed = createContainmentInputSchema.parse(rawInput);

  if (rawInput.actor && (await isSentinelExcludedActor(rawInput.actor, env))) {
    return { outcome: "operator_excluded" };
  }
  if (
    parsed.targetType === "user" &&
    (await isSentinelExcludedUserId(parsed.targetId, env))
  ) {
    return { outcome: "operator_excluded" };
  }

  const sanitizedMeta = sanitizeSentinelMetadata(parsed.metadata);

  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      ["sentinel:containment:global"],
    );

    const existingRes = await client.query<ContainmentRow>(
      `SELECT *
       FROM sentinel_containments
       WHERE target_type = $1
         AND target_id = $2
         AND rule_key = $4
         AND (
           (action_type = $3 AND state = 'active' AND expires_at > NOW())
           OR (triage_status = 'false_positive' AND suppress_until > NOW())
         )
       ORDER BY (state = 'active') DESC, created_at DESC
       LIMIT 1`,
      [parsed.targetType, parsed.targetId, parsed.actionType, parsed.ruleKey],
    );
    const existing = existingRes.rows[0];
    if (existing) {
      if (
        existing.triage_status === "false_positive" &&
        existing.suppress_until &&
        new Date(existing.suppress_until).getTime() > Date.now() &&
        existing.state !== "active"
      ) {
        return {
          outcome: "suppressed_false_positive",
          suppressUntil: toIso(existing.suppress_until),
        };
      }
      return {
        outcome: "reused",
        containment: mapContainmentRow(existing),
      };
    }

    const activeCountRes = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM sentinel_containments
       WHERE state = 'active'
         AND expires_at > NOW()`,
    );
    const activeCount = activeCountRes.rows[0]?.count ?? 0;
    if (activeCount >= rawInput.maxActiveGlobal) {
      return {
        outcome: "circuit_breaker_open",
        activeContainments: activeCount,
      };
    }

    // Expire any elapsed 'active' row for this tuple before inserting so worker lag
    // never blocks re-containment on the partial unique index.
    await client.query(
      `UPDATE sentinel_containments
       SET state = 'expired',
           updated_at = NOW()
       WHERE target_type = $1
         AND target_id = $2
         AND action_type = $3
         AND rule_key = $4
         AND state = 'active'
         AND expires_at <= NOW()`,
      [parsed.targetType, parsed.targetId, parsed.actionType, parsed.ruleKey],
    );

    const insertRes = await client.query<ContainmentRow>(
      `INSERT INTO sentinel_containments (
         target_type,
         target_id,
         action_type,
         rule_key,
         state,
         risk_score,
         reason_code,
         metadata_json,
         starts_at,
         expires_at
       )
       VALUES (
         $1,
         $2,
         $3,
         $4,
         'active',
         $5,
         $6,
         $7::jsonb,
         NOW(),
         NOW() + make_interval(mins => $8)
       )
       ON CONFLICT (target_type, target_id, action_type, rule_key)
       WHERE state = 'active'
       DO NOTHING
       RETURNING *`,
      [
        parsed.targetType,
        parsed.targetId,
        parsed.actionType,
        parsed.ruleKey,
        parsed.riskScore,
        parsed.reasonCode,
        JSON.stringify(sanitizedMeta),
        parsed.ttlMinutes,
      ],
    );

    if (insertRes.rows[0]) {
      return {
        outcome: "created",
        containment: mapContainmentRow(insertRes.rows[0]),
      };
    }

    // Fallback in case a concurrent active unexpired row blocked partial unique insert
    const fallbackRes = await client.query<ContainmentRow>(
      `SELECT *
       FROM sentinel_containments
       WHERE target_type = $1
         AND target_id = $2
         AND action_type = $3
         AND rule_key = $4
         AND state = 'active'
         AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      [parsed.targetType, parsed.targetId, parsed.actionType, parsed.ruleKey],
    );
    if (fallbackRes.rows[0]) {
      return {
        outcome: "reused",
        containment: mapContainmentRow(fallbackRes.rows[0]),
      };
    }

    return {
      outcome: "circuit_breaker_open",
      activeContainments: activeCount,
    };
  });
}

/**
 * Lists currently active, unexpired containments for a target. Always returns
 * `[]` for verified operator accounts.
 */
export async function getActiveContainmentsForTarget(
  params: {
    readonly targetType: SentinelContainmentTargetType;
    readonly targetId: string;
    readonly actor?: SentinelActorContext;
  },
  env: Record<string, string | undefined> = process.env,
): Promise<readonly SentinelContainment[]> {
  if (params.actor && (await isSentinelExcludedActor(params.actor, env))) {
    return [];
  }
  if (
    params.targetType === "user" &&
    (await isSentinelExcludedUserId(params.targetId, env))
  ) {
    return [];
  }

  const res = await query<ContainmentRow>(
    `SELECT *
     FROM sentinel_containments
     WHERE target_type = $1
       AND target_id = $2
       AND state = 'active'
       AND expires_at > NOW()
     ORDER BY created_at DESC`,
    [params.targetType, params.targetId],
  );

  return res.rows.map(mapContainmentRow);
}

/**
 * Transitions elapsed active containments to `expired`.
 */
export async function expireElapsedContainments(): Promise<number> {
  const res = await query<{ id: string }>(
    `UPDATE sentinel_containments
     SET state = 'expired',
         updated_at = NOW()
     WHERE state = 'active'
       AND expires_at <= NOW()
     RETURNING id`,
  );
  return res.rowCount ?? res.rows.length;
}

/**
 * Manually lifts an active containment early (reversibility guarantee).
 */
export async function liftSentinelContainment(params: {
  readonly containmentId: string;
  readonly liftedByUserId: string;
  readonly liftReason?: string | null;
}): Promise<SentinelContainment | null> {
  const cleanReason =
    params.liftReason?.trim().slice(0, 200) || "Lifted by operator";
  const res = await query<ContainmentRow>(
    `UPDATE sentinel_containments
     SET state = 'lifted',
         lifted_at = NOW(),
         lifted_by_user_id = $2,
         lift_reason = $3,
         updated_at = NOW()
     WHERE id = $1
       AND state = 'active'
     RETURNING *`,
    [params.containmentId, params.liftedByUserId, cleanReason],
  );
  const row = res.rows[0];
  return row ? mapContainmentRow(row) : null;
}

/**
 * Persists operator containment triage decisions ('lift', 'confirm_threat', or 'false_positive'),
 * lifting any active restriction and setting a bounded suppression window for false positives.
 */
export async function triageSentinelContainment(params: {
  readonly containmentId: string;
  readonly triagedByUserId: string;
  readonly action: "lift" | "confirm_threat" | "false_positive";
  readonly note?: string | null;
  readonly suppressionMinutes?: number;
}): Promise<SentinelContainment | null> {
  const cleanNote = params.note?.trim().slice(0, 200) || null;

  if (params.action === "lift") {
    const lifted = await liftSentinelContainment({
      containmentId: params.containmentId,
      liftedByUserId: params.triagedByUserId,
      liftReason: cleanNote ?? "Lifted by operator",
    });
    if (lifted) return lifted;
    return getSentinelContainmentById(params.containmentId);
  }

  if (params.action === "confirm_threat") {
    const res = await query<ContainmentRow>(
      `UPDATE sentinel_containments
       SET triage_status = 'confirmed',
           triaged_at = NOW(),
           triaged_by_user_id = $2,
           triage_note = COALESCE($3, triage_note),
           suppress_until = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [params.containmentId, params.triagedByUserId, cleanNote],
    );
    const row = res.rows[0];
    return row ? mapContainmentRow(row) : null;
  }

  const clampedSuppression = Math.max(
    15,
    Math.min(1440, Math.round(params.suppressionMinutes ?? 60)),
  );
  const fpLiftReason = cleanNote ?? "Marked false positive by operator";
  const res = await query<ContainmentRow>(
    `UPDATE sentinel_containments
     SET state = CASE WHEN state = 'active' THEN 'lifted' ELSE state END,
         lifted_at = CASE WHEN state = 'active' THEN NOW() ELSE lifted_at END,
         lifted_by_user_id = CASE WHEN state = 'active' THEN $2 ELSE lifted_by_user_id END,
         lift_reason = CASE WHEN state = 'active' THEN $5 ELSE lift_reason END,
         triage_status = 'false_positive',
         triaged_at = NOW(),
         triaged_by_user_id = $2,
         triage_note = COALESCE($3, triage_note),
         suppress_until = NOW() + make_interval(
           mins => COALESCE(
             (
               SELECT LEAST(1440, GREATEST(COALESCE(window_minutes, 60), COALESCE(cooldown_minutes, 60), $4))
               FROM sentinel_rule_configs
               WHERE rule_key = sentinel_containments.rule_key
               LIMIT 1
             ),
             $4
           )
         ),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      params.containmentId,
      params.triagedByUserId,
      cleanNote,
      clampedSuppression,
      fpLiftReason,
    ],
  );
  const row = res.rows[0];
  return row ? mapContainmentRow(row) : null;
}

export async function countActiveGlobalContainments(): Promise<number> {
  const res = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM sentinel_containments
     WHERE state = 'active'
       AND expires_at > NOW()`,
  );
  return res.rows[0]?.count ?? 0;
}

export async function listRecentContainments(
  limit: number = 50,
): Promise<readonly SentinelContainment[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const res = await query<ContainmentRow>(
    `SELECT *
     FROM sentinel_containments
     ORDER BY created_at DESC
     LIMIT $1`,
    [safeLimit],
  );
  return res.rows.map(mapContainmentRow);
}

export interface SentinelSignalActivityRow {
  readonly signalType: string;
  readonly eventCount: number;
  readonly highSeverityCount: number;
  readonly totalBytes: number;
}

export interface SentinelRouteActivityRow {
  readonly routeKey: string;
  readonly eventCount: number;
  readonly lastSeenAt: string;
}

export interface SentinelActivitySummary {
  readonly signalBreakdown: readonly SentinelSignalActivityRow[];
  readonly topRoutes: readonly SentinelRouteActivityRow[];
  readonly containmentTotals: {
    readonly total: number;
    readonly active: number;
    readonly expired: number;
    readonly lifted: number;
    readonly unreviewed: number;
    readonly confirmed: number;
    readonly falsePositive: number;
  };
  readonly alertTotals: {
    readonly total: number;
    readonly sent: number;
    readonly pending: number;
    readonly failed: number;
    readonly suppressed: number;
    readonly consoleCount: number;
    readonly emailCount: number;
    readonly webhookCount: number;
  };
  readonly baselineHealth: {
    readonly cohortBaselines: number;
    readonly userBaselines: number;
    readonly lastComputedAt: string | null;
  };
}

/**
 * Returns metadata-only Sentinel telemetry, containment, alert outbox, and baseline
 * aggregate summaries for a bounded historical lookback window (`1` to `720` hours).
 */
export async function getSentinelActivitySummary(
  windowHours: number,
): Promise<SentinelActivitySummary> {
  const safeHours = Math.min(720, Math.max(1, Math.round(windowHours)));

  const [signalRes, routeRes, containmentRes, alertRes, baselineRes] =
    await Promise.all([
      query<{
        signal_type: string;
        event_count: number;
        high_severity_count: number;
        total_bytes: string | number;
      }>(
        `SELECT
           signal_type,
           COUNT(*)::int AS event_count,
           COUNT(*) FILTER (WHERE severity IN ('high', 'critical'))::int AS high_severity_count,
           COALESCE(
             SUM(
               CASE
                 WHEN (metadata_json->>'byte_count') ~ '^\\d+$'
                 THEN (metadata_json->>'byte_count')::bigint
                 ELSE 0
               END
             ),
             0
           )::bigint AS total_bytes
         FROM sentinel_telemetry_events
         WHERE created_at >= NOW() - make_interval(hours => $1)
         GROUP BY signal_type
         ORDER BY event_count DESC, signal_type ASC
         LIMIT 12`,
        [safeHours],
      ),
      query<{
        route_key: string;
        event_count: number;
        last_seen_at: Date | string;
      }>(
        `SELECT
           route_key,
           COUNT(*)::int AS event_count,
           MAX(created_at) AS last_seen_at
         FROM sentinel_telemetry_events
         WHERE created_at >= NOW() - make_interval(hours => $1)
         GROUP BY route_key
         ORDER BY event_count DESC, last_seen_at DESC
         LIMIT 10`,
        [safeHours],
      ),
      query<{
        total: number;
        active: number;
        expired: number;
        lifted: number;
        unreviewed: number;
        confirmed: number;
        false_positive: number;
      }>(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE state = 'active')::int AS active,
           COUNT(*) FILTER (WHERE state = 'expired')::int AS expired,
           COUNT(*) FILTER (WHERE state = 'lifted')::int AS lifted,
           COUNT(*) FILTER (WHERE triage_status = 'unreviewed')::int AS unreviewed,
           COUNT(*) FILTER (WHERE triage_status = 'confirmed')::int AS confirmed,
           COUNT(*) FILTER (WHERE triage_status = 'false_positive')::int AS false_positive
         FROM sentinel_containments
         WHERE created_at >= NOW() - make_interval(hours => $1)`,
        [safeHours],
      ),
      query<{
        total: number;
        sent: number;
        pending: number;
        failed: number;
        suppressed: number;
        console_count: number;
        email_count: number;
        webhook_count: number;
      }>(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
           COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
           COUNT(*) FILTER (WHERE status = 'suppressed')::int AS suppressed,
           COUNT(*) FILTER (WHERE channel = 'console')::int AS console_count,
           COUNT(*) FILTER (WHERE channel = 'email')::int AS email_count,
           COUNT(*) FILTER (WHERE channel = 'webhook')::int AS webhook_count
         FROM sentinel_alert_outbox
         WHERE created_at >= NOW() - make_interval(hours => $1)`,
        [safeHours],
      ),
      query<{
        cohort_baselines: number;
        user_baselines: number;
        last_computed_at: Date | string | null;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE scope_type = 'cohort')::int AS cohort_baselines,
           COUNT(*) FILTER (WHERE scope_type = 'user')::int AS user_baselines,
           MAX(last_computed_at) AS last_computed_at
         FROM sentinel_baselines`,
      ),
    ]);

  const cRow = containmentRes.rows[0];
  const aRow = alertRes.rows[0];
  const bRow = baselineRes.rows[0];

  return {
    signalBreakdown: signalRes.rows.map((r) => ({
      signalType: r.signal_type,
      eventCount: Number(r.event_count ?? 0),
      highSeverityCount: Number(r.high_severity_count ?? 0),
      totalBytes: Number(r.total_bytes ?? 0),
    })),
    topRoutes: routeRes.rows.map((r) => ({
      routeKey: r.route_key,
      eventCount: Number(r.event_count ?? 0),
      lastSeenAt: toIso(r.last_seen_at),
    })),
    containmentTotals: {
      total: Number(cRow?.total ?? 0),
      active: Number(cRow?.active ?? 0),
      expired: Number(cRow?.expired ?? 0),
      lifted: Number(cRow?.lifted ?? 0),
      unreviewed: Number(cRow?.unreviewed ?? 0),
      confirmed: Number(cRow?.confirmed ?? 0),
      falsePositive: Number(cRow?.false_positive ?? 0),
    },
    alertTotals: {
      total: Number(aRow?.total ?? 0),
      sent: Number(aRow?.sent ?? 0),
      pending: Number(aRow?.pending ?? 0),
      failed: Number(aRow?.failed ?? 0),
      suppressed: Number(aRow?.suppressed ?? 0),
      consoleCount: Number(aRow?.console_count ?? 0),
      emailCount: Number(aRow?.email_count ?? 0),
      webhookCount: Number(aRow?.webhook_count ?? 0),
    },
    baselineHealth: {
      cohortBaselines: Number(bRow?.cohort_baselines ?? 0),
      userBaselines: Number(bRow?.user_baselines ?? 0),
      lastComputedAt: bRow?.last_computed_at
        ? toIso(bRow.last_computed_at)
        : null,
    },
  };
}

/**
 * Queries historical `sentinel_containments` with bounded lookback, state, triage, and rule filters.
 */
export async function listFilteredContainments(params?: {
  readonly windowHours?: number;
  readonly state?: SentinelContainmentState | "all";
  readonly triageStatus?: SentinelTriageStatus | "all";
  readonly ruleKey?: string | "all";
  readonly limit?: number;
}): Promise<readonly SentinelContainment[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.round(params?.limit ?? 50)));
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (
    typeof params?.windowHours === "number" &&
    Number.isFinite(params.windowHours)
  ) {
    const safeHours = Math.min(720, Math.max(1, Math.round(params.windowHours)));
    values.push(safeHours);
    conditions.push(`created_at >= NOW() - make_interval(hours => $${values.length})`);
  }

  if (params?.state && params.state !== "all") {
    values.push(params.state);
    conditions.push(`state = $${values.length}`);
  }

  if (params?.triageStatus && params.triageStatus !== "all") {
    values.push(params.triageStatus);
    conditions.push(`triage_status = $${values.length}`);
  }

  if (params?.ruleKey && params.ruleKey !== "all") {
    values.push(params.ruleKey);
    conditions.push(`rule_key = $${values.length}`);
  }

  values.push(safeLimit);
  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const res = await query<ContainmentRow>(
    `SELECT *
     FROM sentinel_containments
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${values.length}`,
    values,
  );
  return res.rows.map(mapContainmentRow);
}

export async function getSentinelContainmentById(
  id: string,
): Promise<SentinelContainment | null> {
  const res = await query<ContainmentRow>(
    `SELECT *
     FROM sentinel_containments
     WHERE id = $1
     LIMIT 1`,
    [id],
  );
  const row = res.rows[0];
  return row ? mapContainmentRow(row) : null;
}

export async function listRecentSentinelAlerts(
  limit: number = 50,
): Promise<readonly SentinelAlertOutboxRecord[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const res = await query<AlertOutboxRow>(
    `SELECT *
     FROM sentinel_alert_outbox
     ORDER BY created_at DESC
     LIMIT $1`,
    [safeLimit],
  );
  return res.rows.map(mapAlertRow);
}

export async function readBucketSummary(params: {
  readonly scopeType: SentinelBucketScopeType;
  readonly scopeKey: string;
  readonly signalType: string;
  readonly windowMinutes: SentinelWindowMinutes;
  readonly sinceIso: string;
}): Promise<{
  readonly eventCount: number;
  readonly totalBytes: number;
  readonly riskPoints: number;
  readonly correlatedSignalsCount: number;
}> {
  const res = await query<{
    event_count: number;
    total_bytes: string | number;
    risk_points: number;
    correlated_signals_count?: number;
  }>(
    `SELECT
       COALESCE(SUM(event_count) FILTER (WHERE signal_type = $3), 0)::int AS event_count,
       COALESCE(SUM(total_bytes) FILTER (WHERE signal_type = $3), 0)::bigint AS total_bytes,
       COALESCE(SUM(risk_points) FILTER (WHERE signal_type = $3), 0)::int AS risk_points,
       COUNT(DISTINCT signal_type) FILTER (WHERE event_count > 0)::int AS correlated_signals_count
     FROM sentinel_telemetry_buckets
     WHERE scope_type = $1
       AND scope_key = $2
       AND window_minutes = $4
       AND bucket_start >= $5::timestamptz`,
    [
      params.scopeType,
      params.scopeKey,
      params.signalType,
      params.windowMinutes,
      params.sinceIso,
    ],
  );
  const row = res.rows[0];
  return {
    eventCount: row?.event_count ?? 0,
    totalBytes: Number(row?.total_bytes ?? 0),
    riskPoints: row?.risk_points ?? 0,
    correlatedSignalsCount: Math.max(
      1,
      Number(row?.correlated_signals_count ?? 1),
    ),
  };
}

export async function listSentinelRuleConfigs(): Promise<
  readonly SentinelRuleConfig[]
> {
  const res = await query<RuleRow>(
    `SELECT *
     FROM sentinel_rule_configs
     ORDER BY domain ASC, rule_key ASC`,
  );
  return res.rows.map(mapRuleRow);
}

export async function getSentinelRuleConfig(
  ruleKey: string,
): Promise<SentinelRuleConfig | null> {
  const res = await query<RuleRow>(
    `SELECT *
     FROM sentinel_rule_configs
     WHERE rule_key = $1
     LIMIT 1`,
    [ruleKey],
  );
  const row = res.rows[0];
  return row ? mapRuleRow(row) : null;
}

export async function updateSentinelRuleConfig(rawInput: {
  readonly ruleKey: string;
  readonly mode?: SentinelRuleMode;
  readonly weight?: number;
  readonly windowMinutes?: SentinelWindowMinutes;
  readonly thresholdCount?: number;
  readonly containmentAction?: SentinelContainmentAction;
  readonly containmentTtlMinutes?: number;
  readonly cooldownMinutes?: number;
  readonly updatedByUserId?: string | null;
}): Promise<SentinelRuleConfig | null> {
  const input = sentinelRuleUpdateSchema.parse(rawInput);

  const res = await query<RuleRow>(
    `UPDATE sentinel_rule_configs
     SET mode = COALESCE($2, mode),
         weight = COALESCE($3, weight),
         window_minutes = COALESCE($4, window_minutes),
         threshold_count = COALESCE($5, threshold_count),
         containment_action = COALESCE($6, containment_action),
         containment_ttl_minutes = COALESCE($7, containment_ttl_minutes),
         cooldown_minutes = COALESCE($8, cooldown_minutes),
         updated_by_user_id = COALESCE($9, updated_by_user_id),
         updated_at = NOW()
     WHERE rule_key = $1
     RETURNING *`,
    [
      input.ruleKey,
      input.mode ?? null,
      input.weight ?? null,
      input.windowMinutes ?? null,
      input.thresholdCount ?? null,
      input.containmentAction ?? null,
      input.containmentTtlMinutes ?? null,
      input.cooldownMinutes ?? null,
      input.updatedByUserId ?? null,
    ],
  );

  const row = res.rows[0];
  return row ? mapRuleRow(row) : null;
}

export type EnqueueSentinelAlertResult =
  | { readonly enqueued: true; readonly alert: SentinelAlertOutboxRecord }
  | { readonly enqueued: false; readonly reason: "cooldown_active" };

/**
 * Enqueues a masked metadata-only Sentinel alert into `sentinel_alert_outbox`,
 * suppressing duplicates while an earlier alert with the same `dedupeKey` has
 * an active `cooldown_until > NOW()`.
 */
export async function enqueueSentinelAlert(params: {
  readonly dedupeKey: string;
  readonly channel: SentinelAlertChannel;
  readonly severity: SentinelSeverity;
  readonly ruleKey?: string | null;
  readonly containmentId?: string | null;
  readonly cooldownMinutes: number;
  readonly payload: SentinelAlertMaskInput;
}): Promise<EnqueueSentinelAlertResult> {
  const cooldownMinutes = Math.min(1440, Math.max(1, Math.round(params.cooldownMinutes)));
  const maskedPayload = maskSentinelAlertPayload(params.payload);

  return withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
      [`sentinel_alert:${params.dedupeKey}`],
    );

    const activeCooldown = await client.query<{ id: string }>(
      `SELECT id
       FROM sentinel_alert_outbox
       WHERE dedupe_key = $1
         AND status IN ('pending', 'sent', 'failed')
         AND cooldown_until > NOW()
       LIMIT 1`,
      [params.dedupeKey],
    );

    if (activeCooldown.rows.length > 0) {
      return { enqueued: false, reason: "cooldown_active" };
    }

    const inserted = await client.query<AlertOutboxRow>(
      `INSERT INTO sentinel_alert_outbox (
         dedupe_key,
         channel,
         severity,
         rule_key,
         containment_id,
         status,
         cooldown_until,
         payload_json
       )
       VALUES (
         $1,
         $2,
         $3,
         $4,
         $5,
         'pending',
         NOW() + make_interval(mins => $6),
         $7::jsonb
       )
       RETURNING *`,
      [
        params.dedupeKey,
        params.channel,
        params.severity,
        params.ruleKey ?? null,
        params.containmentId ?? null,
        cooldownMinutes,
        JSON.stringify(maskedPayload),
      ],
    );

    return {
      enqueued: true,
      alert: mapAlertRow(inserted.rows[0]!),
    };
  });
}

/**
 * Atomically claims due outbox alerts using `FOR UPDATE SKIP LOCKED` and bumps
 * `next_attempt_at` as a 5-minute lease so concurrent sweeps/workers never
 * double-send the same alert.
 */
export async function claimPendingSentinelAlerts(
  limit: number = 25,
): Promise<readonly SentinelAlertOutboxRecord[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  return withTransaction(async (client) => {
    const res = await client.query<AlertOutboxRow>(
      `WITH claimed AS (
         SELECT id
         FROM sentinel_alert_outbox
         WHERE status = 'pending'
           AND next_attempt_at <= NOW()
           AND attempts < max_attempts
         ORDER BY next_attempt_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE sentinel_alert_outbox AS outbox
       SET next_attempt_at = NOW() + INTERVAL '5 minutes',
           updated_at = NOW()
       FROM claimed
       WHERE outbox.id = claimed.id
       RETURNING outbox.*`,
      [safeLimit],
    );
    return res.rows.map(mapAlertRow);
  });
}

export type SentinelSweepLockResult<T> =
  | { readonly acquired: true; readonly result: T }
  | { readonly acquired: false };

const SENTINEL_SWEEP_LOCK_KEY = "gateward:sentinel:sweep";

/**
 * Serializes Sentinel watchdog + alert sweeps with a non-blocking PostgreSQL
 * session advisory lock so rapid concurrent sweep clicks skip safely instead
 * of racing on expired containments or duplicate alert dispatches.
 */
export async function withSentinelSweepLock<T>(
  fn: () => Promise<T>,
): Promise<SentinelSweepLockResult<T>> {
  const client = await getPool().connect();
  let lockAcquired = false;
  let unlockFailed = false;
  let clientBroken = false;
  const onClientError = () => {
    clientBroken = true;
  };
  client.on?.("error", onClientError);

  try {
    const lockRes = await client.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired`,
      [SENTINEL_SWEEP_LOCK_KEY],
    );
    lockAcquired = Boolean(lockRes.rows[0]?.acquired);
    if (!lockAcquired) {
      return { acquired: false };
    }
    const result = await fn();
    return { acquired: true, result };
  } finally {
    if (lockAcquired) {
      await client
        .query(
          `SELECT pg_advisory_unlock(hashtextextended($1, 0))`,
          [SENTINEL_SWEEP_LOCK_KEY],
        )
        .catch(() => {
          unlockFailed = true;
        });
    }
    client.off?.("error", onClientError);
    client.release(unlockFailed || clientBroken ? true : undefined);
  }
}

export async function markSentinelAlertResult(params: {
  readonly alertId: string;
  readonly outcome: "sent" | "suppressed" | "retry" | "failed";
  readonly errorMessage?: string | null;
  readonly retryDelaySeconds?: number;
}): Promise<SentinelAlertOutboxRecord | null> {
  const cleanError =
    params.errorMessage
      ?.replace(/\S+@\S+/g, "[redacted-email]")
      .trim()
      .slice(0, 300) ?? null;

  if (params.outcome === "sent") {
    const res = await query<AlertOutboxRow>(
      `UPDATE sentinel_alert_outbox
       SET status = 'sent',
           attempts = attempts + 1,
           sent_at = NOW(),
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [params.alertId],
    );
    return res.rows[0] ? mapAlertRow(res.rows[0]) : null;
  }

  if (params.outcome === "suppressed") {
    const res = await query<AlertOutboxRow>(
      `UPDATE sentinel_alert_outbox
       SET status = 'suppressed',
           last_error = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [params.alertId, cleanError],
    );
    return res.rows[0] ? mapAlertRow(res.rows[0]) : null;
  }

  if (params.outcome === "failed") {
    const res = await query<AlertOutboxRow>(
      `UPDATE sentinel_alert_outbox
       SET status = 'failed',
           attempts = attempts + 1,
           last_error = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [params.alertId, cleanError],
    );
    return res.rows[0] ? mapAlertRow(res.rows[0]) : null;
  }

  const delaySeconds = Math.min(3600, Math.max(15, Math.round(params.retryDelaySeconds ?? 60)));
  const res = await query<AlertOutboxRow>(
    `UPDATE sentinel_alert_outbox
     SET attempts = attempts + 1,
         status = CASE WHEN attempts + 1 >= max_attempts THEN 'failed' ELSE 'pending' END,
         next_attempt_at = NOW() + make_interval(secs => $3),
         last_error = $2,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [params.alertId, cleanError, delaySeconds],
  );
  return res.rows[0] ? mapAlertRow(res.rows[0]) : null;
}
