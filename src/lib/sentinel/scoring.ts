import type { PlanTier } from "@/lib/entitlements/plans";
import {
  isSentinelExcludedActor,
  isSentinelExcludedUserId,
  type SentinelActorContext,
} from "@/lib/sentinel/operator-blindness";
import { isSentinelWebhookConfigured } from "@/lib/sentinel/alerts";
import {
  applyTimeBoxedContainmentAtomic,
  enqueueSentinelAlert,
} from "@/lib/sentinel/repository";
import type {
  SentinelBaseline,
  SentinelContainment,
  SentinelContainmentTargetType,
  SentinelMaturityBand,
  SentinelRuleConfig,
  SentinelSeverity,
} from "@/lib/sentinel/types";

export const SENTINEL_CONTAINMENT_SCORE_THRESHOLD = 75;
export const DEFAULT_MAX_ACTIVE_CONTAINMENTS = 25;

export function resolveMaxActiveContainments(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.SENTINEL_MAX_ACTIVE_CONTAINMENTS?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return DEFAULT_MAX_ACTIVE_CONTAINMENTS;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return DEFAULT_MAX_ACTIVE_CONTAINMENTS;
  }
  return Math.min(500, parsed);
}

export type SentinelTripwireKind = "threshold_breached" | "baseline_anomaly";

export interface SentinelEvaluationInput {
  readonly rule: SentinelRuleConfig;
  readonly observedCount: number;
  readonly correlatedSignalsCount?: number;
  readonly baseline?: SentinelBaseline | null;
  readonly planTier?: PlanTier;
  readonly maturityBand?: SentinelMaturityBand;
}

export interface SentinelScoreBreakdown {
  readonly score: number;
  readonly weightPoints: number;
  readonly extremeBurstBonus: number;
  readonly baselineBonus: number;
  readonly correlationBonus: number;
  readonly maturityMultiplier: number;
  readonly planMultiplier: number;
  readonly tripwires: readonly SentinelTripwireKind[];
  readonly tripwireFired: boolean;
  readonly meetsContainmentThreshold: boolean;
}

function getMaturityMultiplier(band?: SentinelMaturityBand): number {
  switch (band) {
    case "new":
      return 1.1;
    case "established":
      return 0.85;
    case "warming":
    default:
      return 1.0;
  }
}

function getPlanMultiplier(tier?: PlanTier): number {
  switch (tier) {
    case "free":
      return 1.05;
    case "pro":
      return 0.95;
    case "team":
      return 0.9;
    default:
      return 1.0;
  }
}

/**
 * Pure deterministic behavioral scorer enforcing `Tripwire + Score >= 75`.
 */
export function computeSentinelScore(
  input: SentinelEvaluationInput,
): SentinelScoreBreakdown {
  const observed = Math.max(0, Math.round(input.observedCount));
  const correlated = Math.max(1, Math.round(input.correlatedSignalsCount ?? 1));
  const threshold = Math.max(1, input.rule.thresholdCount);

  const tripwires: SentinelTripwireKind[] = [];
  if (observed >= threshold) {
    tripwires.push("threshold_breached");
  }

  const baseline = input.baseline ?? null;
  if (
    baseline &&
    baseline.sampleCount >= 5 &&
    observed >= 3 &&
    observed >=
      Math.max(
        baseline.p99Value * 1.5,
        baseline.meanValue + 3 * baseline.stddevValue,
      )
  ) {
    tripwires.push("baseline_anomaly");
  }

  const ratio = Math.min(2.0, observed / threshold);
  const weightPoints = Math.round(input.rule.weight * ratio);
  const extremeBurstBonus =
    observed > threshold * 2
      ? Math.min(35, Math.round((observed / threshold - 2.0) * 20))
      : 0;

  let baselineBonus = 0;
  if (baseline && baseline.sampleCount >= 5 && observed > baseline.p95Value) {
    const scale = Math.max(1, baseline.stddevValue || baseline.meanValue || 1);
    const excessRatio = (observed - baseline.p95Value) / scale;
    baselineBonus = Math.min(25, Math.max(0, Math.round(excessRatio * 8)));
  }

  const correlationBonus = Math.min(20, Math.max(0, (correlated - 1) * 10));
  const maturityMultiplier = getMaturityMultiplier(input.maturityBand);
  const planMultiplier = getPlanMultiplier(input.planTier);

  const rawScore =
    (weightPoints + extremeBurstBonus + baselineBonus + correlationBonus) *
    maturityMultiplier *
    planMultiplier;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const tripwireFired = tripwires.length > 0;

  return {
    score,
    weightPoints,
    extremeBurstBonus,
    baselineBonus,
    correlationBonus,
    maturityMultiplier,
    planMultiplier,
    tripwires,
    tripwireFired,
    meetsContainmentThreshold:
      tripwireFired && score >= SENTINEL_CONTAINMENT_SCORE_THRESHOLD,
  };
}

export type SentinelRuleDecision =
  | { readonly decision: "excluded_operator" }
  | { readonly decision: "ignored_off" }
  | {
      readonly decision: "below_threshold";
      readonly breakdown: SentinelScoreBreakdown;
    }
  | {
      readonly decision: "suppressed_false_positive";
      readonly breakdown: SentinelScoreBreakdown;
      readonly suppressUntil: string;
    }
  | {
      readonly decision: "shadow_alert";
      readonly breakdown: SentinelScoreBreakdown;
      readonly alertEnqueued: boolean;
    }
  | {
      readonly decision: "circuit_breaker_open";
      readonly breakdown: SentinelScoreBreakdown;
      readonly activeContainments: number;
    }
  | {
      readonly decision: "contained";
      readonly breakdown: SentinelScoreBreakdown;
      readonly containment: SentinelContainment;
      readonly alertEnqueued: boolean;
    };

function severityFromScore(score: number): SentinelSeverity {
  if (score >= 90) return "critical";
  if (score >= 75) return "high";
  if (score >= 50) return "medium";
  return "low";
}

/**
 * Evaluates a Sentinel rule against observed metadata signals and executes
 * `off` / `shadow` / `enforce` behavior with operator blindness, `Tripwire + Score >= 75`,
 * global circuit-breaker protection, and cooldown-deduplicated dual alerts.
 */
export async function evaluateAndApplySentinelRule(
  params: SentinelEvaluationInput & {
    readonly targetType: SentinelContainmentTargetType;
    readonly targetId: string;
    readonly actor?: SentinelActorContext;
    readonly ipHash?: string | null;
    readonly metadata?: Readonly<Record<string, unknown>>;
  },
  env: Record<string, string | undefined> = process.env,
): Promise<SentinelRuleDecision> {
  if (params.actor && (await isSentinelExcludedActor(params.actor, env))) {
    return { decision: "excluded_operator" };
  }
  if (
    params.targetType === "user" &&
    (await isSentinelExcludedUserId(params.targetId, env))
  ) {
    return { decision: "excluded_operator" };
  }

  if (params.rule.mode === "off") {
    return { decision: "ignored_off" };
  }

  const breakdown = computeSentinelScore(params);
  if (!breakdown.meetsContainmentThreshold) {
    return { decision: "below_threshold", breakdown };
  }

  const severity = severityFromScore(breakdown.score);
  const dedupeBase = `${params.rule.ruleKey}:${params.targetType}:${params.targetId}`;

  if (params.rule.mode === "shadow") {
    const alertRes = await enqueueSentinelAlert({
      dedupeKey: `shadow:${dedupeBase}`,
      channel: "console",
      severity,
      ruleKey: params.rule.ruleKey,
      cooldownMinutes: params.rule.cooldownMinutes,
      payload: {
        summary: `Shadow rule ${params.rule.ruleKey} matched (${breakdown.tripwires.join(", ")})`,
        ruleKey: params.rule.ruleKey,
        targetType: params.targetType,
        targetId: params.targetId,
        ipHash: params.ipHash,
        riskScore: breakdown.score,
        eventCount: params.observedCount,
        extra: { mode: "shadow" },
      },
    });
    return {
      decision: "shadow_alert",
      breakdown,
      alertEnqueued: alertRes.enqueued,
    };
  }

  const maxActive = resolveMaxActiveContainments(env);
  const atomicRes = await applyTimeBoxedContainmentAtomic(
    {
      targetType: params.targetType,
      targetId: params.targetId,
      actionType: params.rule.containmentAction,
      ruleKey: params.rule.ruleKey,
      ttlMinutes: params.rule.containmentTtlMinutes,
      riskScore: breakdown.score,
      reasonCode: breakdown.tripwires.join("+").toUpperCase(),
      maxActiveGlobal: maxActive,
      metadata: {
        ...(params.metadata ?? {}),
        observed_count: params.observedCount,
        tripwires: breakdown.tripwires.join(","),
      },
      actor: params.actor,
    },
    env,
  );

  if (atomicRes.outcome === "operator_excluded") {
    return { decision: "excluded_operator" };
  }

  if (atomicRes.outcome === "suppressed_false_positive") {
    return {
      decision: "suppressed_false_positive",
      breakdown,
      suppressUntil: atomicRes.suppressUntil,
    };
  }

  if (atomicRes.outcome === "reused") {
    return {
      decision: "contained",
      breakdown,
      containment: atomicRes.containment,
      alertEnqueued: false,
    };
  }

  const webhookEnabled = isSentinelWebhookConfigured(env);

  if (atomicRes.outcome === "circuit_breaker_open") {
    const activeCount = atomicRes.activeContainments;
    const cbSummary = `Global Sentinel circuit breaker active (${activeCount}/${maxActive} containments); skipping new containment for ${params.rule.ruleKey}`;
    const cbPromises = [
      enqueueSentinelAlert({
        dedupeKey: `circuit_breaker:console:${params.rule.ruleKey}`,
        channel: "console",
        severity: "critical",
        ruleKey: params.rule.ruleKey,
        cooldownMinutes: params.rule.cooldownMinutes,
        payload: {
          summary: cbSummary,
          ruleKey: params.rule.ruleKey,
          riskScore: breakdown.score,
        },
      }),
      enqueueSentinelAlert({
        dedupeKey: `circuit_breaker:email:${params.rule.ruleKey}`,
        channel: "email",
        severity: "critical",
        ruleKey: params.rule.ruleKey,
        cooldownMinutes: params.rule.cooldownMinutes,
        payload: {
          summary: cbSummary,
          ruleKey: params.rule.ruleKey,
          riskScore: breakdown.score,
        },
      }),
    ];
    if (webhookEnabled) {
      cbPromises.push(
        enqueueSentinelAlert({
          dedupeKey: `circuit_breaker:webhook:${params.rule.ruleKey}`,
          channel: "webhook",
          severity: "critical",
          ruleKey: params.rule.ruleKey,
          cooldownMinutes: params.rule.cooldownMinutes,
          payload: {
            summary: cbSummary,
            ruleKey: params.rule.ruleKey,
            riskScore: breakdown.score,
          },
        }),
      );
    }
    await Promise.all(cbPromises);
    return {
      decision: "circuit_breaker_open",
      breakdown,
      activeContainments: activeCount,
    };
  }

  const containment = atomicRes.containment;
  const alertSummary = `Time-boxed containment (${containment.actionType}) applied for ${params.rule.ruleKey}`;
  const enforcePayload = {
    summary: alertSummary,
    ruleKey: params.rule.ruleKey,
    targetType: params.targetType,
    targetId: params.targetId,
    ipHash: params.ipHash,
    riskScore: breakdown.score,
    eventCount: params.observedCount,
    containmentAction: containment.actionType,
    expiresAt: containment.expiresAt,
  };
  const enforcePromises = [
    enqueueSentinelAlert({
      dedupeKey: `enforce:console:${dedupeBase}`,
      channel: "console",
      severity,
      ruleKey: params.rule.ruleKey,
      containmentId: containment.id,
      cooldownMinutes: params.rule.cooldownMinutes,
      payload: enforcePayload,
    }),
    enqueueSentinelAlert({
      dedupeKey: `enforce:email:${dedupeBase}`,
      channel: "email",
      severity,
      ruleKey: params.rule.ruleKey,
      containmentId: containment.id,
      cooldownMinutes: params.rule.cooldownMinutes,
      payload: enforcePayload,
    }),
  ];
  if (webhookEnabled) {
    enforcePromises.push(
      enqueueSentinelAlert({
        dedupeKey: `enforce:webhook:${dedupeBase}`,
        channel: "webhook",
        severity,
        ruleKey: params.rule.ruleKey,
        containmentId: containment.id,
        cooldownMinutes: params.rule.cooldownMinutes,
        payload: enforcePayload,
      }),
    );
  }
  const alertResults = await Promise.all(enforcePromises);

  return {
    decision: "contained",
    breakdown,
    containment,
    alertEnqueued: alertResults.some((result) => result.enqueued),
  };
}
