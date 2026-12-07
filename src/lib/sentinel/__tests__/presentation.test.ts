import { describe, expect, it } from "vitest";
import {
  deriveSentinelPosture,
  describeAlert,
  describeContainment,
  describeRuleConsequence,
  formatWatchdogMetricValue,
  getSignalTypeLabel,
  getTriageStatusMeta,
  getWatchdogPresentation,
  isRuleDraftDirty,
  requiresEnforceStepUp,
  type SentinelOverviewInput,
} from "@/lib/sentinel/presentation";
import type {
  SentinelAlertOutboxRecord,
  SentinelContainment,
  SentinelRuleConfig,
} from "@/lib/sentinel/types";
import {
  deriveSentinelWatchdogSnapshot,
  type SentinelRawHealthSignals,
} from "@/lib/sentinel/watchdogs";

function makeHealthySignals(
  overrides?: Partial<SentinelRawHealthSignals>,
): SentinelRawHealthSignals {
  return {
    emailConfigured: true,
    usingResendApi: true,
    isProduction: true,
    emailSent24h: 20,
    emailFailed24h: 0,
    emailDeadLetter24h: 0,
    emailDailyQuota: 100,
    storageHealthy: true,
    activeStorageBytes: 50 * 1024 * 1024,
    storageQuotaBytes: 10 * 1024 * 1024 * 1024,
    unpurgedExpiredOrBurned: 0,
    dbHealthy: true,
    dbLatencyMs: 12,
    poolTotal: 2,
    poolIdle: 2,
    poolWaiting: 0,
    poolMax: 10,
    jobsPending: 0,
    jobsFailed: 0,
    jobsDeadLetter: 0,
    jobsOverdue: 0,
    lastJobCompletedAt: "2026-12-05T20:00:00.000Z",
    webhookPending24h: 0,
    webhookFailed24h: 0,
    webhookDeadLetter24h: 0,
    billingEvents24h: 3,
    ...overrides,
  };
}

function makeRule(overrides?: Partial<SentinelRuleConfig>): SentinelRuleConfig {
  return {
    ruleKey: "auth.credential_stuffing",
    displayName: "Credential stuffing burst",
    description:
      "Elevated failed sign-in attempts across accounts or IP hashes within a short window.",
    domain: "auth",
    mode: "shadow",
    weight: 35,
    windowMinutes: 15,
    thresholdCount: 12,
    containmentAction: "pow_step_up",
    containmentTtlMinutes: 30,
    cooldownMinutes: 60,
    updatedByUserId: null,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    ...overrides,
  };
}

function makeContainment(
  overrides?: Partial<SentinelContainment>,
): SentinelContainment {
  return {
    id: "cont-1",
    targetType: "ip_hash",
    targetId: "abcdef1234567890",
    actionType: "pow_step_up",
    ruleKey: "auth.credential_stuffing",
    state: "active",
    riskScore: 84,
    reasonCode: "THRESHOLD_BREACHED",
    metadata: { observed_count: 18 },
    startsAt: "2026-12-05T20:00:00.000Z",
    expiresAt: "2026-12-05T20:30:00.000Z",
    liftedAt: null,
    liftedByUserId: null,
    liftReason: null,
    createdAt: "2026-12-05T20:00:00.000Z",
    updatedAt: "2026-12-05T20:00:00.000Z",
    ...overrides,
  };
}

function makeAlert(
  overrides?: Partial<SentinelAlertOutboxRecord>,
): SentinelAlertOutboxRecord {
  return {
    id: "alert-1",
    dedupeKey: "shadow:auth.credential_stuffing:ip_hash:abcdef123456",
    channel: "console",
    severity: "high",
    ruleKey: "auth.credential_stuffing",
    containmentId: null,
    status: "sent",
    cooldownUntil: "2026-12-05T21:00:00.000Z",
    attempts: 1,
    maxAttempts: 5,
    nextAttemptAt: "2026-12-05T20:00:00.000Z",
    sentAt: "2026-12-05T20:01:00.000Z",
    lastError: null,
    payload: {
      summary: "Shadow rule auth.credential_stuffing matched",
    },
    createdAt: "2026-12-05T20:00:00.000Z",
    updatedAt: "2026-12-05T20:01:00.000Z",
    ...overrides,
  };
}

function makeOverview(
  overrides?: Partial<SentinelOverviewInput>,
): SentinelOverviewInput {
  return {
    health: deriveSentinelWatchdogSnapshot(
      makeHealthySignals(),
      Date.parse("2026-12-05T20:05:00.000Z"),
    ),
    containments: [],
    alerts: [],
    rules: [makeRule(), makeRule({ ruleKey: "abuse.report_cluster", mode: "enforce" })],
    circuit_breaker: {
      active_count: 0,
      max_active: 25,
      open: false,
    },
    ...overrides,
  };
}

describe("Gateward Sentinel UI presentation helpers (Batch F)", () => {
  it("derives Healthy, Attention Needed, and Action Required postures accurately", () => {
    const healthy = deriveSentinelPosture(makeOverview());
    expect(healthy.level).toBe("healthy");
    expect(healthy.label).toBe("Healthy");
    expect(healthy.badgeVariant).toBe("success");
    expect(healthy.enforcingRules).toBe(1);
    expect(healthy.shadowRules).toBe(1);

    const warningWatchdog = deriveSentinelPosture(
      makeOverview({
        health: deriveSentinelWatchdogSnapshot(
          makeHealthySignals({ jobsFailed: 2 }),
        ),
      }),
    );
    expect(warningWatchdog.level).toBe("attention");
    expect(warningWatchdog.label).toBe("Attention Needed");
    expect(warningWatchdog.badgeVariant).toBe("warning");

    const activeContainment = deriveSentinelPosture(
      makeOverview({
        circuit_breaker: { active_count: 1, max_active: 25, open: false },
      }),
    );
    expect(activeContainment.level).toBe("attention");

    const pendingAlert = deriveSentinelPosture(
      makeOverview({
        alerts: [makeAlert({ status: "pending" })],
      }),
    );
    expect(pendingAlert.level).toBe("attention");

    const degradedWatchdog = deriveSentinelPosture(
      makeOverview({
        health: deriveSentinelWatchdogSnapshot(
          makeHealthySignals({ jobsDeadLetter: 1 }),
        ),
      }),
    );
    expect(degradedWatchdog.level).toBe("action_required");
    expect(degradedWatchdog.label).toBe("Action Required");
    expect(degradedWatchdog.badgeVariant).toBe("danger");

    const openCircuit = deriveSentinelPosture(
      makeOverview({
        circuit_breaker: { active_count: 25, max_active: 25, open: true },
      }),
    );
    expect(openCircuit.level).toBe("action_required");

    const failedAlert = deriveSentinelPosture(
      makeOverview({
        alerts: [makeAlert({ status: "failed", lastError: "SMTP timeout" })],
      }),
    );
    expect(failedAlert.level).toBe("action_required");
  });

  it("maps all 5 watchdogs with meters/highlights and auto-expands details only when degraded or critical", () => {
    const healthySnap = deriveSentinelWatchdogSnapshot(makeHealthySignals());
    for (const check of healthySnap.checks) {
      const pres = getWatchdogPresentation(check);
      expect(pres.defaultOpenDetails).toBe(false);
      expect(pres.technicalItems.some((item) => item.key === "watchdog_id")).toBe(
        true,
      );
      if (
        check.id === "email_quota" ||
        check.id === "storage_reaper" ||
        check.id === "database_pool"
      ) {
        expect(pres.meter).not.toBeNull();
      } else {
        expect(pres.highlights).toHaveLength(3);
      }
    }

    const warningSnap = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({ jobsFailed: 1 }),
    );
    const workerWarning = warningSnap.checks.find(
      (c) => c.id === "worker_queues",
    );
    expect(workerWarning).toBeDefined();
    expect(getWatchdogPresentation(workerWarning!).defaultOpenDetails).toBe(
      false,
    );

    const criticalSnap = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({ dbHealthy: false }),
    );
    const dbCritical = criticalSnap.checks.find(
      (c) => c.id === "database_pool",
    );
    expect(dbCritical).toBeDefined();
    expect(getWatchdogPresentation(dbCritical!).defaultOpenDetails).toBe(true);

    expect(formatWatchdogMetricValue("active_bytes", 1048576)).toBe("1.0 MB");
    expect(formatWatchdogMetricValue("latency_ms", 24)).toBe("24 ms");
    expect(formatWatchdogMetricValue("configured", true)).toBe("yes");
    expect(
      formatWatchdogMetricValue("last_completed_at", "2026-12-05T20:00:00.000Z"),
    ).toContain("UTC");
  });

  it("describes containments, alerts, and rules in plain English with dirty and step-up checks", () => {
    const rule = makeRule();
    const contDesc = describeContainment(makeContainment(), [rule]);
    expect(contDesc.title).toBe(
      "Proof-of-Work step-up — Credential stuffing burst",
    );
    expect(contDesc.targetPrefix).toBe("abcdef123456");
    expect(contDesc.targetLabel).toBe("Hashed IP address");
    expect(contDesc.summary).toContain("lifts automatically");

    const liftedDesc = describeContainment(
      makeContainment({ state: "lifted", liftReason: "False positive" }),
      [rule],
    );
    expect(liftedDesc.stateMeta.label).toBe("Lifted");
    expect(liftedDesc.summary).toContain("False positive");

    const alertDesc = describeAlert(makeAlert(), [rule]);
    expect(alertDesc.title).toBe("Credential stuffing burst");
    expect(alertDesc.statusMeta.label).toBe("Delivered");
    expect(alertDesc.defaultOpenDetails).toBe(false);

    const failedAlertDesc = describeAlert(
      makeAlert({
        ruleKey: null,
        status: "failed",
        payload: { summary: "[Storage] Probe failed", watchdog_id: "storage_reaper" },
      }),
      [rule],
    );
    expect(failedAlertDesc.title).toBe("Encrypted storage & expiration reaper");
    expect(failedAlertDesc.defaultOpenDetails).toBe(true);

    expect(describeRuleConsequence(rule)).toContain("12 events in 15m");
    expect(
      isRuleDraftDirty(rule, {
        mode: "shadow",
        weight: "35",
        windowMinutes: 15,
        thresholdCount: "12",
        containmentTtlMinutes: "30",
      }),
    ).toBe(false);
    expect(
      isRuleDraftDirty(rule, {
        mode: "enforce",
        weight: "35",
        windowMinutes: 15,
        thresholdCount: "12",
        containmentTtlMinutes: "30",
      }),
    ).toBe(true);

    expect(requiresEnforceStepUp("shadow", "enforce")).toBe(true);
    expect(requiresEnforceStepUp("enforce", "enforce")).toBe(true);
    expect(requiresEnforceStepUp("enforce", "shadow")).toBe(true);
    expect(requiresEnforceStepUp("shadow", "off")).toBe(false);
  });

  it("maps Sentinel signal types and triage statuses to plain-English copy", () => {
    expect(getSignalTypeLabel("auth.login_failed")).toBe("Failed sign-in");
    expect(getSignalTypeLabel("auth.recovery_failed")).toBe(
      "Failed account recovery",
    );
    expect(getSignalTypeLabel("pow.failed")).toBe(
      "Proof-of-Work challenge failed",
    );
    expect(getSignalTypeLabel("quota.exceeded")).toBe(
      "Plan or storage quota hit",
    );
    expect(getSignalTypeLabel("custom.unknown_signal")).toBe(
      "custom.unknown_signal",
    );

    expect(getTriageStatusMeta("unreviewed")).toEqual({
      label: "Unreviewed",
      badgeVariant: "neutral",
    });
    expect(getTriageStatusMeta("confirmed")).toEqual({
      label: "Confirmed threat",
      badgeVariant: "danger",
    });
    expect(getTriageStatusMeta("false_positive")).toEqual({
      label: "False positive",
      badgeVariant: "neutral",
    });
    expect(getTriageStatusMeta(undefined)).toEqual({
      label: "Unreviewed",
      badgeVariant: "neutral",
    });
  });
});
