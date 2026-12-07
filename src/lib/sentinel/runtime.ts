import type { PlanTier } from "@/lib/entitlements/plans";
import type { RateLimitPolicy } from "@/lib/security/rate-limit";
import {
  isSentinelExcludedActor,
  type SentinelActorContext,
} from "@/lib/sentinel/operator-blindness";
import {
  getActiveContainmentsForTarget,
  getSentinelBaseline,
  getSentinelRuleConfig,
  readBucketSummary,
  recordSentinelTelemetry,
} from "@/lib/sentinel/repository";
import { evaluateAndApplySentinelRule } from "@/lib/sentinel/scoring";
import {
  computeBucketStart,
  type SentinelBucketScopeType,
  type SentinelContainment,
  type SentinelContainmentAction,
  type SentinelContainmentTargetType,
  type SentinelMaturityBand,
  type SentinelRuleConfig,
  type SentinelSeverity,
  type SentinelSignalType,
} from "@/lib/sentinel/types";
import { jsonNoStore } from "@/lib/transfers/responses";

export const SENTINEL_RULE_CACHE_TTL_MS = 15_000;
export const SENTINEL_POW_STEP_UP_BITS = 4;
export const MAX_CONCURRENT_TELEMETRY_WRITES = 8;

interface CachedRuleEntry {
  readonly rule: SentinelRuleConfig | null;
  readonly expiresAtMs: number;
}

declare global {
  var __gatewardSentinelRuleCache: Map<string, CachedRuleEntry> | undefined;
}

const inFlightRuleLoads = new Map<string, Promise<SentinelRuleConfig | null>>();
let activeTelemetryWrites = 0;
let droppedTelemetryWrites = 0;

export interface SentinelRuntimeStats {
  readonly activeTelemetryWrites: number;
  readonly droppedTelemetryWrites: number;
  readonly maxConcurrentTelemetryWrites: number;
}

export function getSentinelRuntimeStats(): SentinelRuntimeStats {
  return {
    activeTelemetryWrites,
    droppedTelemetryWrites,
    maxConcurrentTelemetryWrites: MAX_CONCURRENT_TELEMETRY_WRITES,
  };
}

export function resetSentinelRuntimeStatsForTests(): void {
  activeTelemetryWrites = 0;
  droppedTelemetryWrites = 0;
}

function getRuleCache(): Map<string, CachedRuleEntry> {
  if (!globalThis.__gatewardSentinelRuleCache) {
    globalThis.__gatewardSentinelRuleCache = new Map();
  }
  return globalThis.__gatewardSentinelRuleCache;
}

export function invalidateSentinelRuleCache(): void {
  globalThis.__gatewardSentinelRuleCache?.clear();
  inFlightRuleLoads.clear();
}

function isDatabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.DATABASE_URL?.trim());
}

/**
 * Fetches a Sentinel rule config with a 15-second in-memory cache so high-volume
 * endpoints skip database reads when rules are disabled (`off`).
 */
export async function getCachedSentinelRuleConfig(
  ruleKey: string,
  env: Record<string, string | undefined> = process.env,
): Promise<SentinelRuleConfig | null> {
  if (!isDatabaseConfigured(env)) {
    return null;
  }

  const nowMs = Date.now();
  const cache = getRuleCache();
  const cached = cache.get(ruleKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.rule;
  }

  const inFlight = inFlightRuleLoads.get(ruleKey);
  if (inFlight) {
    return inFlight;
  }

  const loadPromise = (async () => {
    try {
      const rule = await getSentinelRuleConfig(ruleKey);
      cache.set(ruleKey, {
        rule,
        expiresAtMs: Date.now() + SENTINEL_RULE_CACHE_TTL_MS,
      });
      return rule;
    } catch {
      return null;
    } finally {
      inFlightRuleLoads.delete(ruleKey);
    }
  })();

  inFlightRuleLoads.set(ruleKey, loadPromise);
  return loadPromise;
}

export interface EmitSentinelSignalParams {
  readonly signalType: SentinelSignalType;
  readonly severity?: SentinelSeverity;
  readonly routeKey: string;
  readonly statusCode?: number | null;
  readonly ruleKey?: string | null;
  readonly actor?: SentinelActorContext;
  readonly orgId?: string | null;
  readonly ipHash?: string | null;
  readonly targetType?: SentinelContainmentTargetType;
  readonly targetId?: string;
  readonly weightPoints?: number;
  readonly byteCount?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly planTier?: PlanTier;
  readonly maturityBand?: SentinelMaturityBand;
}

/**
 * Non-blocking, operator-blind metadata telemetry emitter.
 * Records sanitized boundary telemetry and evaluates any active `shadow`/`enforce`
 * rule without ever throwing or degrading user-facing requests.
 */
export async function emitSentinelSignal(
  params: EmitSentinelSignalParams,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (!isDatabaseConfigured(env)) {
    return;
  }

  if (activeTelemetryWrites >= MAX_CONCURRENT_TELEMETRY_WRITES) {
    droppedTelemetryWrites += 1;
    return;
  }

  activeTelemetryWrites += 1;
  try {
    if (params.actor && (await isSentinelExcludedActor(params.actor, env))) {
      return;
    }

    const rule = params.ruleKey
      ? await getCachedSentinelRuleConfig(params.ruleKey, env)
      : null;

    if (rule && rule.mode === "off") {
      return;
    }

    const effectiveTargetType: SentinelContainmentTargetType | null =
      params.targetType ??
      (params.actor?.userId
        ? "user"
        : params.ipHash
          ? "ip_hash"
          : null);
    const effectiveTargetId: string | null =
      params.targetId ??
      params.actor?.userId ??
      params.ipHash ??
      null;

    const bucketWindows =
      rule && !([5, 15, 60] as readonly number[]).includes(rule.windowMinutes)
        ? ([5, 15, 60, rule.windowMinutes] as const)
        : ([5, 15, 60] as const);

    const occurredAt = new Date();
    const rec = await recordSentinelTelemetry(
      {
        signalType: params.signalType,
        severity: params.severity ?? "info",
        actor: params.actor,
        orgId: params.orgId,
        ipHash: params.ipHash,
        resourceId:
          effectiveTargetType === "resource" ? effectiveTargetId : null,
        routeKey: params.routeKey,
        statusCode: params.statusCode,
        weightPoints: params.weightPoints ?? 1,
        byteCount: params.byteCount ?? 0,
        metadata: params.metadata,
        bucketWindows,
        occurredAt,
      },
      env,
    );

    if (!rec.recorded || !rule || rule.mode === "off") {
      return;
    }

    if (!effectiveTargetType || !effectiveTargetId) {
      return;
    }

    const bucketScopeType: SentinelBucketScopeType = effectiveTargetType;
    const bucketScopeKey = effectiveTargetId;

    const sinceIso = computeBucketStart(
      occurredAt,
      rule.windowMinutes,
    ).toISOString();

    const summary = await readBucketSummary({
      scopeType: bucketScopeType,
      scopeKey: bucketScopeKey,
      signalType: params.signalType,
      windowMinutes: rule.windowMinutes,
      sinceIso,
    });

    let baseline =
      bucketScopeType === "user"
        ? await getSentinelBaseline({
            scopeType: "user",
            scopeKey: bucketScopeKey,
            metricKey: params.signalType,
            windowMinutes: 60,
          }).catch(() => null)
        : null;

    if (!baseline && bucketScopeType === "user" && params.planTier && params.maturityBand) {
      baseline = await getSentinelBaseline({
        scopeType: "cohort",
        scopeKey: `cohort:${params.planTier}:${params.maturityBand}`,
        metricKey: params.signalType,
        windowMinutes: 60,
      }).catch(() => null);
    }

    await evaluateAndApplySentinelRule(
      {
        rule,
        observedCount: summary.eventCount,
        correlatedSignalsCount: summary.correlatedSignalsCount ?? 1,
        baseline,
        planTier: params.planTier,
        maturityBand: params.maturityBand,
        targetType: effectiveTargetType,
        targetId: effectiveTargetId,
        actor: params.actor,
        ipHash: params.ipHash,
        metadata: params.metadata,
      },
      env,
    );
  } catch {
    // Telemetry and live scoring must never disrupt primary user traffic.
  } finally {
    activeTelemetryWrites = Math.max(0, activeTelemetryWrites - 1);
  }
}

export interface ActiveContainmentHit {
  readonly containment: SentinelContainment;
  readonly retryAfterSeconds: number;
}

/**
 * Fail-open check for active reversible Sentinel containments matching `actions`.
 * Always returns `null` for verified `OPERATOR_EMAILS` accounts or on transient DB error.
 */
export async function checkActiveSentinelContainment(
  params: {
    readonly targetType: SentinelContainmentTargetType;
    readonly targetId: string;
    readonly actions: readonly SentinelContainmentAction[];
    readonly actor?: SentinelActorContext;
  },
  env: Record<string, string | undefined> = process.env,
): Promise<ActiveContainmentHit | null> {
  if (!isDatabaseConfigured(env) || !params.targetId.trim()) {
    return null;
  }

  try {
    if (params.actor && (await isSentinelExcludedActor(params.actor, env))) {
      return null;
    }

    const active = await getActiveContainmentsForTarget(
      {
        targetType: params.targetType,
        targetId: params.targetId,
        actor: params.actor,
      },
      env,
    );

    const match = active.find((item) =>
      params.actions.includes(item.actionType),
    );
    if (!match) {
      return null;
    }

    const remainingMs = Date.parse(match.expiresAt) - Date.now();
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(Number.isFinite(remainingMs) ? remainingMs / 1000 : 60),
    );
    return { containment: match, retryAfterSeconds };
  } catch {
    return null;
  }
}

/**
 * Halves rate-limit budget (floor 1) when an active `rate_limit_tighten` containment applies.
 */
export function resolveTightenedRateLimit(
  policy: RateLimitPolicy,
  hit: ActiveContainmentHit | null,
): RateLimitPolicy {
  if (!hit || hit.containment.actionType !== "rate_limit_tighten") {
    return policy;
  }
  return {
    ...policy,
    maxRequests: Math.max(1, Math.floor(policy.maxRequests / 2)),
  };
}

/**
 * Boosts PoW leading-zero bits (+4, capped at 24) when `pow_step_up` is active.
 */
export function resolveSteppedUpPowDifficulty(
  baseDifficultyBits: number,
  hit: ActiveContainmentHit | null,
): number {
  if (
    baseDifficultyBits <= 0 ||
    !hit ||
    hit.containment.actionType !== "pow_step_up"
  ) {
    return baseDifficultyBits;
  }
  return Math.min(24, baseDifficultyBits + SENTINEL_POW_STEP_UP_BITS);
}

/**
 * Builds a uniform HTTP 429 response for time-boxed reversible containments.
 */
export function sentinelContainmentResponse(
  hit: ActiveContainmentHit,
): Response {
  const isResourceTarget = hit.containment.targetType === "resource";
  const code = isResourceTarget
    ? "SENTINEL_RESOURCE_PAUSED"
    : hit.containment.actionType === "link_creation_pause"
      ? "SENTINEL_LINK_CREATION_PAUSED"
      : hit.containment.actionType === "upload_cooldown"
        ? "SENTINEL_UPLOAD_COOLDOWN"
        : "SENTINEL_GUEST_THROTTLED";

  const error = isResourceTarget
    ? "Access to this shared link is temporarily paused due to automated safety checks. Please try again later."
    : hit.containment.actionType === "link_creation_pause"
      ? "Link creation is temporarily paused due to unusual automated activity. Please wait and try again."
      : hit.containment.actionType === "upload_cooldown"
        ? "Uploads are temporarily in cooldown due to unusual traffic. Please wait and try again."
        : "Access is temporarily throttled due to repeated verification failures. Please wait and try again.";

  const res = jsonNoStore(
    {
      error,
      code,
      retry_after_seconds: hit.retryAfterSeconds,
    },
    429,
  );
  res.headers.set("Retry-After", String(hit.retryAfterSeconds));
  return res;
}
