"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import {
  SentinelTechnicalDisclosure,
  type SentinelTechnicalItem,
} from "@/components/operator/SentinelTechnicalDisclosure";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  ProgressBar,
  Select,
  useToast,
} from "@/components/ui";
import { formatShortTimestamp } from "@/lib/operator/format";
import {
  describeAlert,
  describeContainment,
  describeRuleConsequence,
  getContainmentActionMeta,
  getRuleDomainLabel,
  getRuleModeMeta,
  getSignalTypeLabel,
  getTriageStatusMeta,
  getWatchdogPresentation,
  getWatchdogStatusMeta,
  isRuleDraftDirty,
  requiresEnforceStepUp,
  type SentinelRuleDraft,
} from "@/lib/sentinel/presentation";
import type { SentinelActivitySummary } from "@/lib/sentinel/repository";
import type {
  SentinelAlertOutboxRecord,
  SentinelContainment,
  SentinelRuleConfig,
  SentinelRuleMode,
  SentinelWindowMinutes,
} from "@/lib/sentinel/types";
import {
  SENTINEL_RULE_MODES,
  SENTINEL_WINDOW_MINUTES,
} from "@/lib/sentinel/types";
import type {
  SentinelHealthSnapshot,
  SentinelSweepResult,
} from "@/lib/sentinel/watchdogs";

export interface SentinelOverviewResponse {
  readonly ok: boolean;
  readonly health: SentinelHealthSnapshot;
  readonly containments: readonly SentinelContainment[];
  readonly alerts: readonly SentinelAlertOutboxRecord[];
  readonly rules: readonly SentinelRuleConfig[];
  readonly circuit_breaker: {
    readonly active_count: number;
    readonly max_active: number;
    readonly open: boolean;
  };
  readonly runtime?: {
    readonly activeTelemetryWrites: number;
    readonly droppedTelemetryWrites: number;
    readonly maxConcurrentTelemetryWrites: number;
  };
  readonly channels?: {
    readonly emailConfigured: boolean;
    readonly webhookConfigured: boolean;
    readonly webhookSigned: boolean;
  };
  readonly code?: string;
  readonly error?: string;
}

export type SentinelHistoryWindow = "24h" | "7d" | "30d";

interface SentinelHistoryResponse {
  readonly ok: boolean;
  readonly window: SentinelHistoryWindow;
  readonly windowHours: number;
  readonly summary: SentinelActivitySummary;
  readonly containments: readonly SentinelContainment[];
  readonly channels?: {
    readonly emailConfigured: boolean;
    readonly webhookConfigured: boolean;
    readonly webhookSigned: boolean;
  };
  readonly code?: string;
  readonly error?: string;
}

export type SentinelOverviewTab = "health" | "threats" | "history" | "rules";

type TriageAction = "lift" | "confirm_threat" | "false_positive";

interface SentinelCommandPanelsProps {
  readonly activeTab: SentinelOverviewTab;
  readonly overview?: SentinelOverviewResponse | null;
  readonly loading?: boolean;
  readonly loadError?: string | null;
  readonly sweeping?: boolean;
  readonly onRefresh?: () => Promise<void>;
  readonly onRunSweep?: () => Promise<void>;
}

function ruleToDraft(rule: SentinelRuleConfig): SentinelRuleDraft {
  return {
    mode: rule.mode,
    weight: String(rule.weight),
    windowMinutes: rule.windowMinutes,
    thresholdCount: String(rule.thresholdCount),
    containmentTtlMinutes: String(rule.containmentTtlMinutes),
  };
}

function buildContainmentTechnicalItems(
  c: SentinelContainment,
): SentinelTechnicalItem[] {
  const items: SentinelTechnicalItem[] = [
    { label: "Containment ID", key: "id", value: c.id, mono: true },
    { label: "Rule key", key: "rule_key", value: c.ruleKey, mono: true },
    { label: "Action type", key: "action_type", value: c.actionType, mono: true },
    { label: "Reason code", key: "reason_code", value: c.reasonCode, mono: true },
    {
      label: "Masked target",
      key: "target",
      value: `${c.targetType}:${c.targetId.slice(0, 12)}`,
      mono: true,
    },
    {
      label: "Started",
      key: "starts_at",
      value: formatShortTimestamp(c.startsAt),
      mono: true,
    },
    {
      label: "Expires",
      key: "expires_at",
      value: formatShortTimestamp(c.expiresAt),
      mono: true,
    },
    {
      label: "Lifted at",
      key: "lifted_at",
      value: formatShortTimestamp(c.liftedAt),
      mono: true,
    },
    {
      label: "Triage status",
      key: "triage_status",
      value: c.triageStatus ?? "unreviewed",
      mono: true,
    },
    {
      label: "Suppressed until",
      key: "suppress_until",
      value: c.suppressUntil ? formatShortTimestamp(c.suppressUntil) : "none",
      mono: true,
    },
  ];
  if (c.triageNote) {
    items.push({
      label: "Triage note",
      key: "triage_note",
      value: c.triageNote,
    });
  }
  if (c.liftReason) {
    items.push({
      label: "Lift note",
      key: "lift_reason",
      value: c.liftReason,
    });
  }
  for (const [k, v] of Object.entries(c.metadata)) {
    items.push({
      label: k,
      key: `meta.${k}`,
      value: v === null ? "none" : String(v),
      mono: true,
    });
  }
  return items;
}

function buildAlertTechnicalItems(
  alert: SentinelAlertOutboxRecord,
): SentinelTechnicalItem[] {
  const items: SentinelTechnicalItem[] = [
    { label: "Alert ID", key: "id", value: alert.id, mono: true },
    { label: "Dedupe key", key: "dedupe_key", value: alert.dedupeKey, mono: true },
    {
      label: "Rule key",
      key: "rule_key",
      value: alert.ruleKey ?? "watchdog/system",
      mono: true,
    },
    {
      label: "Containment ID",
      key: "containment_id",
      value: alert.containmentId ?? "none",
      mono: true,
    },
    {
      label: "Delivery attempts",
      key: "attempts",
      value: `${alert.attempts} / ${alert.maxAttempts}`,
      mono: true,
    },
    {
      label: "Cooldown until",
      key: "cooldown_until",
      value: formatShortTimestamp(alert.cooldownUntil),
      mono: true,
    },
    {
      label: "Next attempt",
      key: "next_attempt_at",
      value: formatShortTimestamp(alert.nextAttemptAt),
      mono: true,
    },
    {
      label: "Sent at",
      key: "sent_at",
      value: formatShortTimestamp(alert.sentAt),
      mono: true,
    },
  ];
  if (alert.lastError) {
    items.push({
      label: "Last error",
      key: "last_error",
      value: alert.lastError,
      mono: true,
    });
  }
  for (const [k, v] of Object.entries(alert.payload)) {
    if (k === "summary") continue;
    items.push({
      label: k,
      key: `payload.${k}`,
      value: v === null ? "none" : String(v),
      mono: true,
    });
  }
  return items;
}

export function SentinelCommandPanels({
  activeTab,
  overview: controlledOverview,
  loading: controlledLoading,
  loadError: controlledError,
  sweeping: controlledSweeping,
  onRefresh,
  onRunSweep,
}: SentinelCommandPanelsProps) {
  const isControlled = controlledOverview !== undefined;
  const router = useRouter();
  const toast = useToast();

  const [internalData, setInternalData] =
    useState<SentinelOverviewResponse | null>(null);
  const [internalLoading, setInternalLoading] = useState(!isControlled);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalSweeping, setInternalSweeping] = useState(false);

  const [triagingAction, setTriagingAction] = useState<{
    id: string;
    action: TriageAction;
  } | null>(null);
  const [expandedNoteIds, setExpandedNoteIds] = useState<
    Record<string, boolean>
  >({});
  const [triageNotes, setTriageNotes] = useState<Record<string, string>>({});

  const [containmentStateFilter, setContainmentStateFilter] = useState("all");
  const [containmentTriageFilter, setContainmentTriageFilter] = useState("all");
  const [containmentRuleFilter, setContainmentRuleFilter] = useState("all");
  const [alertChannelFilter, setAlertChannelFilter] = useState("all");
  const [alertStatusFilter, setAlertStatusFilter] = useState("all");

  const [historyWindow, setHistoryWindow] =
    useState<SentinelHistoryWindow>("24h");
  const [historyStateFilter, setHistoryStateFilter] = useState("all");
  const [historyTriageFilter, setHistoryTriageFilter] = useState("all");
  const [historyRuleFilter, setHistoryRuleFilter] = useState("all");
  const [historyResult, setHistoryResult] = useState<{
    readonly key: string;
    readonly payload: SentinelHistoryResponse;
  } | null>(null);
  const [manualHistoryLoading, setManualHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const historyQueryKey = `${historyWindow}:${historyStateFilter}:${historyTriageFilter}:${historyRuleFilter}`;
  const historyData = historyResult?.payload ?? null;
  const historyLoading =
    manualHistoryLoading ||
    (activeTab === "history" &&
      historyError === null &&
      historyResult?.key !== historyQueryKey);

  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);
  const [draftOverrides, setDraftOverrides] = useState<
    Record<string, SentinelRuleDraft>
  >({});
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingEnforceRuleKey, setPendingEnforceRuleKey] = useState<
    string | null
  >(null);
  const [pendingTriage, setPendingTriage] = useState<{
    containmentId: string;
    action: TriageAction;
  } | null>(null);

  const data = isControlled ? controlledOverview : internalData;
  const loading = isControlled ? (controlledLoading ?? false) : internalLoading;
  const loadError = isControlled ? (controlledError ?? null) : internalError;
  const sweeping = isControlled
    ? (controlledSweeping ?? false)
    : internalSweeping;

  const standaloneLoadOverview = useCallback(async () => {
    setInternalLoading(true);
    setInternalError(null);
    try {
      const res = await fetch("/api/operator/sentinel/overview", {
        cache: "no-store",
      });
      const payload = (await res
        .json()
        .catch(() => null)) as SentinelOverviewResponse | null;

      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load Sentinel telemetry.");
      }

      setInternalData(payload);
    } catch (err) {
      setInternalError(
        err instanceof Error ? err.message : "Failed to load Sentinel data.",
      );
    } finally {
      setInternalLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (isControlled) {
      return;
    }
    let cancelled = false;
    void fetch("/api/operator/sentinel/overview", { cache: "no-store" })
      .then(async (res) => {
        const payload = (await res
          .json()
          .catch(() => null)) as SentinelOverviewResponse | null;
        if (cancelled) return;
        if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
          router.push("/operator/unlock?next=%2Foperator");
          return;
        }
        if (!res.ok || !payload?.ok) {
          throw new Error(
            payload?.error ?? "Unable to load Sentinel telemetry.",
          );
        }
        setInternalData(payload);
      })
      .catch((err) => {
        if (!cancelled) {
          setInternalError(
            err instanceof Error ? err.message : "Failed to load Sentinel data.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setInternalLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isControlled, router]);

  const refreshOverview = onRefresh ?? standaloneLoadOverview;

  const loadHistory = useCallback(async () => {
    setManualHistoryLoading(true);
    setHistoryError(null);
    try {
      const params = new URLSearchParams({
        window: historyWindow,
        state: historyStateFilter,
        triage: historyTriageFilter,
        rule: historyRuleFilter,
      });
      const res = await fetch(
        `/api/operator/sentinel/history?${params.toString()}`,
        { cache: "no-store" },
      );
      const payload = (await res
        .json()
        .catch(() => null)) as SentinelHistoryResponse | null;
      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error ?? "Unable to load Sentinel activity history.",
        );
      }
      setHistoryResult({ key: historyQueryKey, payload });
    } catch (err) {
      setHistoryError(
        err instanceof Error
          ? err.message
          : "Failed to load Sentinel activity history.",
      );
    } finally {
      setManualHistoryLoading(false);
    }
  }, [
    historyQueryKey,
    historyRuleFilter,
    historyStateFilter,
    historyTriageFilter,
    historyWindow,
    router,
  ]);

  useEffect(() => {
    if (activeTab !== "history") {
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams({
      window: historyWindow,
      state: historyStateFilter,
      triage: historyTriageFilter,
      rule: historyRuleFilter,
    });
    void fetch(`/api/operator/sentinel/history?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const payload = (await res
          .json()
          .catch(() => null)) as SentinelHistoryResponse | null;
        if (cancelled) return;
        if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
          router.push("/operator/unlock?next=%2Foperator");
          return;
        }
        if (!res.ok || !payload?.ok) {
          throw new Error(
            payload?.error ?? "Unable to load Sentinel activity history.",
          );
        }
        setHistoryError(null);
        setHistoryResult({ key: historyQueryKey, payload });
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(
            err instanceof Error
              ? err.message
              : "Failed to load Sentinel activity history.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    historyQueryKey,
    historyRuleFilter,
    historyStateFilter,
    historyTriageFilter,
    historyWindow,
    router,
  ]);

  async function standaloneHandleRunSweep() {
    setInternalSweeping(true);
    try {
      const res = await fetch("/api/operator/sentinel/sweep", {
        method: "POST",
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        sweep?: SentinelSweepResult;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok || !payload.sweep) {
        throw new Error(payload?.error ?? "Unable to run Sentinel sweep.");
      }

      if (payload.sweep.skippedDueToLock) {
        toast.info(
          "Sweep already running",
          "Another watchdog sweep currently holds the advisory lock.",
        );
      } else {
        toast.success(
          "Watchdog sweep completed",
          `Expired ${payload.sweep.expiredContainments} containment(s), enqueued ${payload.sweep.alertsEnqueued} alert(s), dispatched ${payload.sweep.dispatch.sent}.`,
        );
      }
      await standaloneLoadOverview();
    } catch (err) {
      toast.error(
        "Sweep failed",
        err instanceof Error ? err.message : "Unable to run Sentinel sweep.",
      );
    } finally {
      setInternalSweeping(false);
    }
  }

  const handleRunSweep = onRunSweep ?? standaloneHandleRunSweep;

  async function ensureStepUpReady(): Promise<boolean> {
    const statusRes = await fetch("/api/operator/step-up/status", {
      cache: "no-store",
    });
    const statusData = (await statusRes.json().catch(() => null)) as {
      ok?: boolean;
      verified?: boolean;
      code?: string;
    } | null;
    if (
      statusRes.status === 403 &&
      statusData?.code === "OPERATOR_UNLOCK_REQUIRED"
    ) {
      router.push("/operator/unlock?next=%2Foperator");
      return false;
    }
    if (!statusRes.ok || !statusData?.ok) {
      throw new Error("Unable to verify operator step-up status.");
    }
    return Boolean(statusData.verified);
  }

  async function handleTriage(
    containmentId: string,
    action: TriageAction,
    options?: { skipStepUpCheck?: boolean },
  ) {
    setTriagingAction({ id: containmentId, action });
    const rawNote = triageNotes[containmentId]?.trim() ?? "";
    try {
      if (!options?.skipStepUpCheck) {
        const verified = await ensureStepUpReady();
        if (!verified) {
          setPendingTriage({ containmentId, action });
          setStepUpOpen(true);
          return;
        }
      }

      const res = await fetch(
        `/api/operator/sentinel/containments/${encodeURIComponent(containmentId)}/triage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            rawNote.length > 0 ? { action, note: rawNote } : { action },
          ),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingTriage({ containmentId, action });
        setStepUpOpen(true);
        return;
      }
      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to triage containment.");
      }

      setTriageNotes((prev) => {
        if (!(containmentId in prev)) return prev;
        const next = { ...prev };
        delete next[containmentId];
        return next;
      });
      setExpandedNoteIds((prev) => {
        if (!(containmentId in prev)) return prev;
        const next = { ...prev };
        delete next[containmentId];
        return next;
      });

      const actionNotice =
        action === "lift"
          ? "Temporary containment lifted."
          : action === "false_positive"
            ? "Marked as false positive and lifted if active."
            : "Confirmed threat recorded in the governance audit log.";

      toast.success("Containment updated", actionNotice);
      await refreshOverview();
      if (activeTab === "history") {
        await loadHistory();
      }
    } catch (err) {
      toast.error(
        "Triage failed",
        err instanceof Error ? err.message : "Unable to update containment.",
      );
    } finally {
      setTriagingAction(null);
    }
  }

  function updateDraft(
    rule: SentinelRuleConfig,
    patch: Partial<SentinelRuleDraft>,
  ) {
    setDraftOverrides((prev) => {
      const current = prev[rule.ruleKey] ?? ruleToDraft(rule);
      return {
        ...prev,
        [rule.ruleKey]: { ...current, ...patch },
      };
    });
  }

  function resetDraft(ruleKey: string) {
    setDraftOverrides((prev) => {
      if (!(ruleKey in prev)) return prev;
      const next = { ...prev };
      delete next[ruleKey];
      return next;
    });
  }

  async function handleSaveRule(
    rule: SentinelRuleConfig,
    options?: { skipStepUpCheck?: boolean },
  ) {
    const draft = draftOverrides[rule.ruleKey] ?? ruleToDraft(rule);
    const weightRaw = draft.weight.trim();
    const thresholdRaw = draft.thresholdCount.trim();
    const ttlRaw = draft.containmentTtlMinutes.trim();

    if (!/^\d+$/.test(weightRaw) || !/^\d+$/.test(thresholdRaw) || !/^\d+$/.test(ttlRaw)) {
      toast.error(
        "Invalid rule values",
        "Weight, threshold, and containment TTL must be whole numbers.",
      );
      return;
    }

    const weight = Number.parseInt(weightRaw, 10);
    const thresholdCount = Number.parseInt(thresholdRaw, 10);
    const containmentTtlMinutes = Number.parseInt(ttlRaw, 10);

    if (
      weight < 0 ||
      weight > 1000 ||
      thresholdCount < 1 ||
      thresholdCount > 100_000 ||
      containmentTtlMinutes < 5 ||
      containmentTtlMinutes > 1440
    ) {
      toast.error(
        "Out-of-range rule values",
        "Use weight 0–1000, threshold 1–100000, and containment TTL 5–1440 minutes.",
      );
      return;
    }

    setSavingRuleKey(rule.ruleKey);
    try {
      if (
        (rule.mode === "enforce" || draft.mode === "enforce") &&
        !options?.skipStepUpCheck
      ) {
        const verified = await ensureStepUpReady();
        if (!verified) {
          setPendingEnforceRuleKey(rule.ruleKey);
          setStepUpOpen(true);
          return;
        }
      }

      const res = await fetch("/api/operator/sentinel/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleKey: rule.ruleKey,
          mode: draft.mode,
          weight,
          windowMinutes: draft.windowMinutes,
          thresholdCount,
          containmentTtlMinutes,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingEnforceRuleKey(rule.ruleKey);
        setStepUpOpen(true);
        return;
      }
      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to save rule.");
      }

      toast.success(
        "Rule updated",
        `${rule.displayName} saved (${getRuleModeMeta(draft.mode).label} mode).`,
      );
      await refreshOverview();
      resetDraft(rule.ruleKey);
    } catch (err) {
      toast.error(
        "Rule update failed",
        err instanceof Error ? err.message : "Unable to update rule.",
      );
    } finally {
      setSavingRuleKey(null);
    }
  }

  if (loading && !data) {
    return (
      <Card>
        <CardContent>
          <p className="text-sm text-muted">Loading Gateward Sentinel data...</p>
        </CardContent>
      </Card>
    );
  }

  if (loadError && !data) {
    return (
      <AlertBanner
        variant="danger"
        title="Sentinel data unavailable"
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void refreshOverview()}
          >
            Retry
          </Button>
        }
      >
        <p>{loadError}</p>
      </AlertBanner>
    );
  }

  if (!data) {
    return null;
  }

  const overallMeta = getWatchdogStatusMeta(data.health.overallStatus);
  const circuitRatio =
    data.circuit_breaker.active_count /
    Math.max(1, data.circuit_breaker.max_active);
  const pendingEnforceRule = pendingEnforceRuleKey
    ? data.rules.find((r) => r.ruleKey === pendingEnforceRuleKey) ?? null
    : null;

  const filteredContainments = data.containments.filter((c) => {
    if (
      containmentStateFilter !== "all" &&
      c.state !== containmentStateFilter
    ) {
      return false;
    }
    if (
      containmentTriageFilter !== "all" &&
      (c.triageStatus ?? "unreviewed") !== containmentTriageFilter
    ) {
      return false;
    }
    if (
      containmentRuleFilter !== "all" &&
      c.ruleKey !== containmentRuleFilter
    ) {
      return false;
    }
    return true;
  });

  const filteredAlerts = data.alerts.filter((a) => {
    if (alertChannelFilter !== "all" && a.channel !== alertChannelFilter) {
      return false;
    }
    if (alertStatusFilter !== "all" && a.status !== alertStatusFilter) {
      return false;
    }
    return true;
  });

  const channelStatus = data.channels ?? historyData?.channels ?? null;
  const maxSignalCount = Math.max(
    1,
    ...(historyData?.summary.signalBreakdown.map((s) => s.eventCount) ?? [1]),
  );

  return (
    <div className="space-y-6">
      {activeTab === "health" && (
        <>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span>System Health &amp; Quota Watchdogs</span>
                    <Badge variant={overallMeta.badgeVariant} dot>
                      {overallMeta.label}
                    </Badge>
                  </CardTitle>
                  <CardDescription>
                    Checks outbound email quota, encrypted storage cleanup,
                    PostgreSQL pool health, background workers, and webhooks.
                    Last checked {formatShortTimestamp(data.health.checkedAt)}.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={loading}
                    loadingLabel="Refreshing..."
                    onClick={() => void refreshOverview()}
                  >
                    Refresh
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    loading={sweeping}
                    loadingLabel="Sweeping..."
                    onClick={() => void handleRunSweep()}
                  >
                    Run Watchdog Sweep
                  </Button>
                </div>
              </div>
            </CardHeader>
          </Card>

          {(data.runtime?.droppedTelemetryWrites ?? 0) > 0 && (
            <AlertBanner
              variant="warning"
              title="Sentinel backpressure active"
            >
              {data.runtime?.droppedTelemetryWrites} telemetry signal(s) were
              shed in this process to protect API latency under concurrency
              saturation (limit {data.runtime?.maxConcurrentTelemetryWrites} concurrent
              writes).
            </AlertBanner>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {data.health.checks.map((check) => {
              const pres = getWatchdogPresentation(check);
              const cardVariant =
                check.status === "critical" || check.status === "degraded"
                  ? "danger"
                  : check.status === "warning"
                    ? "warning"
                    : "default";

              return (
                <Card key={check.id} variant={cardVariant}>
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <CardTitle className="text-base">{pres.title}</CardTitle>
                        <p className="text-xs text-muted">{pres.purpose}</p>
                      </div>
                      <Badge variant={pres.badgeVariant} dot>
                        {pres.statusLabel}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="mt-3 space-y-3">
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-fg">
                        {pres.summary}
                      </p>
                      <p className="text-xs leading-relaxed text-fg-secondary">
                        {pres.nextStepHint}
                      </p>
                    </div>

                    {pres.meter ? (
                      <ProgressBar
                        label={pres.meter.label}
                        value={pres.meter.value}
                        max={pres.meter.max}
                        detail={pres.meter.detail}
                        variant={pres.meter.variant}
                      />
                    ) : null}

                    {pres.highlights.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2 rounded-lg border border-warm-border bg-warm-canvas px-3 py-2 text-xs">
                        {pres.highlights.map((item) => (
                          <div key={item.label} className="min-w-0">
                            <p className="truncate text-[11px] text-muted">
                              {item.label}
                            </p>
                            <p className="mt-0.5 font-semibold text-fg">
                              {item.value}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <SentinelTechnicalDisclosure
                      title="Technical details"
                      summaryHint="Raw metrics"
                      defaultOpen={pres.defaultOpenDetails}
                      items={pres.technicalItems}
                    />
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {activeTab === "threats" && (
        <>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span>Reversible Containments &amp; Circuit Breaker</span>
                    <Badge
                      variant={
                        data.circuit_breaker.open ? "danger" : "success"
                      }
                      dot
                    >
                      {data.circuit_breaker.open
                        ? `Circuit open (${data.circuit_breaker.active_count}/${data.circuit_breaker.max_active})`
                        : `Active ${data.circuit_breaker.active_count}/${data.circuit_breaker.max_active}`}
                    </Badge>
                  </CardTitle>
                  <CardDescription>
                    Temporary safeguards only trigger when a rule crosses its
                    threshold and reaches a 75+ risk score. Containments
                    auto-expire within 24 hours and never delete files or
                    permanently ban accounts.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={sweeping}
                  loadingLabel="Sweeping..."
                  onClick={() => void handleRunSweep()}
                >
                  Expire &amp; Dispatch
                </Button>
              </div>
            </CardHeader>
            <CardContent className="mt-4 space-y-4">
              <ProgressBar
                label="Global circuit breaker capacity"
                value={data.circuit_breaker.active_count}
                max={Math.max(1, data.circuit_breaker.max_active)}
                detail={`${data.circuit_breaker.active_count} / ${data.circuit_breaker.max_active} active containments`}
                variant={
                  data.circuit_breaker.open
                    ? "danger"
                    : circuitRatio >= 0.75
                      ? "warning"
                      : "accent"
                }
              />

              {data.containments.length === 0 ? (
                <div className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-3 text-xs text-fg-secondary">
                  No temporary containments are active or recorded recently.
                  When an enforced rule detects sustained abuse, reversible
                  safeguards appear here for triage.
                </div>
              ) : (
                <>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <Select
                      id="sentinel-containment-state-filter"
                      label="State"
                      value={containmentStateFilter}
                      onChange={(e) =>
                        setContainmentStateFilter(e.target.value)
                      }
                    >
                      <option value="all">All states</option>
                      <option value="active">Active</option>
                      <option value="expired">Expired</option>
                      <option value="lifted">Lifted</option>
                    </Select>
                    <Select
                      id="sentinel-containment-triage-filter"
                      label="Triage status"
                      value={containmentTriageFilter}
                      onChange={(e) =>
                        setContainmentTriageFilter(e.target.value)
                      }
                    >
                      <option value="all">All reviews</option>
                      <option value="unreviewed">Unreviewed</option>
                      <option value="confirmed">Confirmed threat</option>
                      <option value="false_positive">False positive</option>
                    </Select>
                    <Select
                      id="sentinel-containment-rule-filter"
                      label="Rule"
                      value={containmentRuleFilter}
                      onChange={(e) => setContainmentRuleFilter(e.target.value)}
                    >
                      <option value="all">All rules</option>
                      {data.rules.map((r) => (
                        <option key={r.ruleKey} value={r.ruleKey}>
                          {r.displayName}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <p className="text-xs text-muted">
                    Showing {filteredContainments.length} of{" "}
                    {data.containments.length} containment record(s).
                  </p>

                  {filteredContainments.length === 0 ? (
                    <div className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-3 text-xs text-fg-secondary">
                      No containment records match the selected filters.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredContainments.map((c) => {
                        const desc = describeContainment(c, data.rules);
                        const isTriagingThis = triagingAction?.id === c.id;
                        const noteOpen = Boolean(expandedNoteIds[c.id]);

                        return (
                          <div
                            key={c.id}
                            className="space-y-3 rounded-xl border border-warm-border bg-warm-canvas p-4"
                          >
                            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                              <div className="min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Badge
                                    variant={desc.stateMeta.badgeVariant}
                                    dot
                                  >
                                    {desc.stateMeta.label}
                                  </Badge>
                                  <span className="text-sm font-semibold text-fg">
                                    {desc.title}
                                  </span>
                                  <Badge
                                    size="sm"
                                    variant={
                                      c.riskScore >= 85 ? "danger" : "warning"
                                    }
                                  >
                                    Risk {c.riskScore}/100
                                  </Badge>
                                  {c.triageStatus === "confirmed" && (
                                    <Badge size="sm" variant="danger">
                                      Confirmed threat
                                    </Badge>
                                  )}
                                  {c.triageStatus === "false_positive" && (
                                    <Badge size="sm" variant="neutral">
                                      False positive
                                    </Badge>
                                  )}
                                </div>

                                <p className="text-xs leading-relaxed text-fg-secondary">
                                  {desc.summary}
                                </p>

                                <p className="text-xs text-muted">
                                  Target: {desc.targetLabel} (
                                  <span className="font-mono">
                                    {desc.targetPrefix}
                                  </span>
                                  ) · Expires {formatShortTimestamp(c.expiresAt)}
                                  {c.triageStatus === "false_positive" &&
                                  c.suppressUntil
                                    ? ` · Suppressed until ${formatShortTimestamp(c.suppressUntil)}`
                                    : ""}
                                </p>

                                {c.triageNote ? (
                                  <p className="text-xs text-fg-secondary">
                                    Operator note: {c.triageNote}
                                  </p>
                                ) : null}
                              </div>

                              <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={triagingAction !== null}
                                  onClick={() =>
                                    setExpandedNoteIds((prev) => ({
                                      ...prev,
                                      [c.id]: !prev[c.id],
                                    }))
                                  }
                                >
                                  {noteOpen ? "Hide note" : "Add note"}
                                </Button>
                                {c.state === "active" && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    title="End this temporary restriction immediately"
                                    loading={
                                      isTriagingThis &&
                                      triagingAction?.action === "lift"
                                    }
                                    loadingLabel="Lifting..."
                                    disabled={triagingAction !== null}
                                    onClick={() =>
                                      void handleTriage(c.id, "lift")
                                    }
                                  >
                                    Lift
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  title="Record in audit log that this containment was an accurate threat"
                                  loading={
                                    isTriagingThis &&
                                    triagingAction?.action === "confirm_threat"
                                  }
                                  loadingLabel="Confirming..."
                                  disabled={
                                    triagingAction !== null ||
                                    c.triageStatus === "confirmed"
                                  }
                                  onClick={() =>
                                    void handleTriage(c.id, "confirm_threat")
                                  }
                                >
                                  {c.triageStatus === "confirmed"
                                    ? "Confirmed"
                                    : "Confirm Threat"}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  title="Lift if active, mark false positive, and suppress immediate re-triggers"
                                  loading={
                                    isTriagingThis &&
                                    triagingAction?.action === "false_positive"
                                  }
                                  loadingLabel="Updating..."
                                  disabled={
                                    triagingAction !== null ||
                                    c.triageStatus === "false_positive"
                                  }
                                  onClick={() =>
                                    void handleTriage(c.id, "false_positive")
                                  }
                                >
                                  {c.triageStatus === "false_positive"
                                    ? "Marked False Positive"
                                    : "Mark False Positive"}
                                </Button>
                              </div>
                            </div>

                            {noteOpen ? (
                              <Input
                                id={`containment-note-${c.id}`}
                                label="Optional operator triage note"
                                placeholder="Short explanation saved to audit log (no secrets or links)"
                                maxLength={200}
                                value={triageNotes[c.id] ?? ""}
                                onChange={(e) =>
                                  setTriageNotes((prev) => ({
                                    ...prev,
                                    [c.id]: e.target.value,
                                  }))
                                }
                              />
                            ) : null}

                            <SentinelTechnicalDisclosure
                              title="Technical details"
                              summaryHint="Containment metadata"
                              defaultOpen={false}
                              items={buildContainmentTechnicalItems(c)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <CardTitle>Sentinel Alert Outbox</CardTitle>
                  <CardDescription>
                    Masked, metadata-only alerts deduplicated by rule cooldown
                    window. Zero plaintext filenames, secrets, or raw IPs are
                    included.
                  </CardDescription>
                </div>
                {channelStatus ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Badge size="sm" variant="success">
                      Console active
                    </Badge>
                    <Badge
                      size="sm"
                      variant={
                        channelStatus.emailConfigured ? "success" : "warning"
                      }
                    >
                      {channelStatus.emailConfigured
                        ? "Email ready"
                        : "Email unconfigured"}
                    </Badge>
                    <Badge
                      size="sm"
                      variant={
                        channelStatus.webhookConfigured
                          ? channelStatus.webhookSigned
                            ? "success"
                            : "warning"
                          : "neutral"
                      }
                    >
                      {channelStatus.webhookConfigured
                        ? channelStatus.webhookSigned
                          ? "Webhook signed"
                          : "Webhook unsigned"
                        : "Webhook off"}
                    </Badge>
                  </div>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="mt-4 space-y-4">
              {data.alerts.length === 0 ? (
                <div className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-3 text-xs text-fg-secondary">
                  No Sentinel alerts in outbox. Alerts appear here when a
                  watchdog degrades or a behavioral rule crosses its threshold.
                </div>
              ) : (
                <>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Select
                      id="sentinel-alert-channel-filter"
                      label="Channel"
                      value={alertChannelFilter}
                      onChange={(e) => setAlertChannelFilter(e.target.value)}
                    >
                      <option value="all">All channels</option>
                      <option value="console">Console</option>
                      <option value="email">Email</option>
                      <option value="webhook">Webhook</option>
                    </Select>
                    <Select
                      id="sentinel-alert-status-filter"
                      label="Delivery status"
                      value={alertStatusFilter}
                      onChange={(e) => setAlertStatusFilter(e.target.value)}
                    >
                      <option value="all">All statuses</option>
                      <option value="pending">Pending</option>
                      <option value="sent">Sent</option>
                      <option value="failed">Failed</option>
                      <option value="suppressed">Suppressed</option>
                    </Select>
                  </div>

                  {filteredAlerts.length === 0 ? (
                    <div className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-3 text-xs text-fg-secondary">
                      No alert outbox entries match the selected filters.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredAlerts.map((alert) => {
                        const desc = describeAlert(alert, data.rules);
                        return (
                          <div
                            key={alert.id}
                            className="space-y-2.5 rounded-xl border border-warm-border bg-warm-canvas p-3.5"
                          >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-fg">
                                  {desc.title}
                                </span>
                                <Badge
                                  size="sm"
                                  variant={desc.severityMeta.badgeVariant}
                                >
                                  {desc.severityMeta.label}
                                </Badge>
                                <Badge size="sm" variant="neutral">
                                  {desc.channelLabel}
                                </Badge>
                                <Badge
                                  size="sm"
                                  variant={desc.statusMeta.badgeVariant}
                                  dot
                                >
                                  {desc.statusMeta.label}
                                </Badge>
                              </div>
                              <span className="shrink-0 text-xs text-muted">
                                {formatShortTimestamp(alert.createdAt)}
                              </span>
                            </div>

                            <p className="text-xs leading-relaxed text-fg-secondary">
                              {desc.summary}
                            </p>

                            {alert.lastError ? (
                              <p className="text-xs text-danger-fg">
                                Delivery error: {alert.lastError}
                              </p>
                            ) : null}

                            <SentinelTechnicalDisclosure
                              title="Technical details"
                              summaryHint="Alert metadata"
                              defaultOpen={desc.defaultOpenDetails}
                              items={buildAlertTechnicalItems(alert)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {activeTab === "history" && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle>Activity &amp; Incident History</CardTitle>
                  <CardDescription>
                    Historical telemetry breakdown, high-volume routes,
                    containment outcomes, and baseline rollup health.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: "24h", label: "Last 24 hours" },
                      { id: "7d", label: "Last 7 days" },
                      { id: "30d", label: "Last 30 days" },
                    ] as const
                  ).map((opt) => (
                    <Button
                      key={opt.id}
                      type="button"
                      size="sm"
                      variant={
                        historyWindow === opt.id ? "primary" : "outline"
                      }
                      onClick={() => setHistoryWindow(opt.id)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={historyLoading}
                    loadingLabel="Loading..."
                    onClick={() => void loadHistory()}
                  >
                    Refresh
                  </Button>
                </div>
              </div>
            </CardHeader>
          </Card>

          {historyError ? (
            <AlertBanner
              variant="danger"
              title="Unable to load Sentinel history"
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void loadHistory()}
                >
                  Retry
                </Button>
              }
            >
              <p>{historyError}</p>
            </AlertBanner>
          ) : null}

          {historyLoading && !historyData ? (
            <Card>
              <CardContent>
                <p className="text-xs text-muted">
                  Loading historical telemetry and containment logs...
                </p>
              </CardContent>
            </Card>
          ) : historyData ? (
            <>
              <div className="grid gap-4 md:grid-cols-3">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Containments in window
                    </CardTitle>
                    <CardDescription>
                      Automated safeguards created during this lookback.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-3 space-y-2 text-xs">
                    <p className="text-2xl font-semibold text-fg">
                      {historyData.summary.containmentTotals.total}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge size="sm" variant="warning">
                        Active {historyData.summary.containmentTotals.active}
                      </Badge>
                      <Badge size="sm" variant="danger">
                        Confirmed{" "}
                        {historyData.summary.containmentTotals.confirmed}
                      </Badge>
                      <Badge size="sm" variant="neutral">
                        False positive{" "}
                        {historyData.summary.containmentTotals.falsePositive}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Alert deliveries in window
                    </CardTitle>
                    <CardDescription>
                      Outbox notifications dispatched across all channels.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-3 space-y-2 text-xs">
                    <p className="text-2xl font-semibold text-fg">
                      {historyData.summary.alertTotals.total}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge size="sm" variant="success">
                        Sent {historyData.summary.alertTotals.sent}
                      </Badge>
                      <Badge
                        size="sm"
                        variant={
                          historyData.summary.alertTotals.failed > 0
                            ? "danger"
                            : "neutral"
                        }
                      >
                        Failed {historyData.summary.alertTotals.failed}
                      </Badge>
                      <Badge size="sm" variant="neutral">
                        Webhook {historyData.summary.alertTotals.webhookCount} ·
                        Email {historyData.summary.alertTotals.emailCount}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Behavioral baselines
                    </CardTitle>
                    <CardDescription>
                      Rolling peer-cohort and account activity profiles.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-3 space-y-1.5 text-xs">
                    <p className="text-2xl font-semibold text-fg">
                      {historyData.summary.baselineHealth.cohortBaselines +
                        historyData.summary.baselineHealth.userBaselines}
                    </p>
                    <p className="text-fg-secondary">
                      {historyData.summary.baselineHealth.cohortBaselines}{" "}
                      cohort ·{" "}
                      {historyData.summary.baselineHealth.userBaselines} user
                    </p>
                    <p className="text-muted">
                      Last rollup:{" "}
                      {historyData.summary.baselineHealth.lastComputedAt
                        ? formatShortTimestamp(
                            historyData.summary.baselineHealth.lastComputedAt,
                          )
                        : "Not computed yet"}
                    </p>
                  </CardContent>
                </Card>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Telemetry signal volume
                    </CardTitle>
                    <CardDescription>
                      Metadata-only events grouped by signal category.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-3 space-y-3">
                    {historyData.summary.signalBreakdown.length === 0 ? (
                      <p className="text-xs text-fg-secondary">
                        No telemetry events recorded in this time window.
                      </p>
                    ) : (
                      historyData.summary.signalBreakdown.map((sig) => (
                        <ProgressBar
                          key={sig.signalType}
                          label={getSignalTypeLabel(sig.signalType)}
                          value={sig.eventCount}
                          max={maxSignalCount}
                          detail={`${sig.eventCount}${
                            sig.highSeverityCount > 0
                              ? ` (${sig.highSeverityCount} high/critical)`
                              : ""
                          }`}
                          variant={
                            sig.highSeverityCount > 0 ? "warning" : "accent"
                          }
                        />
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Top active routes
                    </CardTitle>
                    <CardDescription>
                      Highest-frequency Sentinel-monitored endpoints.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="mt-3">
                    {historyData.summary.topRoutes.length === 0 ? (
                      <p className="text-xs text-fg-secondary">
                        No route activity recorded in this time window.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {historyData.summary.topRoutes.map((rt) => (
                          <div
                            key={rt.routeKey}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warm-border bg-warm-canvas px-3 py-2 text-xs"
                          >
                            <span className="truncate font-mono text-fg">
                              {rt.routeKey}
                            </span>
                            <div className="flex items-center gap-2 text-muted">
                              <span>
                                {formatShortTimestamp(rt.lastSeenAt)}
                              </span>
                              <Badge size="sm" variant="neutral">
                                {rt.eventCount}
                              </Badge>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Historical containment log
                  </CardTitle>
                  <CardDescription>
                    Server-filtered incident history across{" "}
                    {historyWindow === "24h"
                      ? "the last 24 hours"
                      : historyWindow === "7d"
                        ? "the last 7 days"
                        : "the last 30 days"}
                    .
                  </CardDescription>
                </CardHeader>
                <CardContent className="mt-4 space-y-4">
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <Select
                      id="sentinel-history-state-filter"
                      label="State"
                      value={historyStateFilter}
                      onChange={(e) => setHistoryStateFilter(e.target.value)}
                    >
                      <option value="all">All states</option>
                      <option value="active">Active</option>
                      <option value="expired">Expired</option>
                      <option value="lifted">Lifted</option>
                    </Select>
                    <Select
                      id="sentinel-history-triage-filter"
                      label="Triage status"
                      value={historyTriageFilter}
                      onChange={(e) => setHistoryTriageFilter(e.target.value)}
                    >
                      <option value="all">All reviews</option>
                      <option value="unreviewed">Unreviewed</option>
                      <option value="confirmed">Confirmed threat</option>
                      <option value="false_positive">False positive</option>
                    </Select>
                    <Select
                      id="sentinel-history-rule-filter"
                      label="Rule"
                      value={historyRuleFilter}
                      onChange={(e) => setHistoryRuleFilter(e.target.value)}
                    >
                      <option value="all">All rules</option>
                      {data.rules.map((r) => (
                        <option key={r.ruleKey} value={r.ruleKey}>
                          {r.displayName}
                        </option>
                      ))}
                    </Select>
                  </div>

                  {historyData.containments.length === 0 ? (
                    <div className="rounded-xl border border-border bg-surface-subtle/60 px-4 py-3 text-xs text-fg-secondary">
                      No historical containments matched these filters.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {historyData.containments.map((c) => {
                        const desc = describeContainment(c, data.rules);
                        const triageMeta = getTriageStatusMeta(c.triageStatus);
                        return (
                          <div
                            key={c.id}
                            className="space-y-2.5 rounded-xl border border-warm-border bg-warm-canvas p-3.5"
                          >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  size="sm"
                                  variant={desc.stateMeta.badgeVariant}
                                  dot
                                >
                                  {desc.stateMeta.label}
                                </Badge>
                                <span className="text-sm font-semibold text-fg">
                                  {desc.title}
                                </span>
                                <Badge
                                  size="sm"
                                  variant={triageMeta.badgeVariant}
                                >
                                  {triageMeta.label}
                                </Badge>
                              </div>
                              <span className="shrink-0 text-xs text-muted">
                                {formatShortTimestamp(c.createdAt)}
                              </span>
                            </div>

                            <p className="text-xs leading-relaxed text-fg-secondary">
                              {desc.summary}
                            </p>

                            <p className="text-xs text-muted">
                              Target: {desc.targetLabel} (
                              <span className="font-mono">
                                {desc.targetPrefix}
                              </span>
                              )
                              {c.suppressUntil
                                ? ` · Suppressed until ${formatShortTimestamp(c.suppressUntil)}`
                                : ""}
                              {c.triageNote ? ` · Note: ${c.triageNote}` : ""}
                            </p>

                            <SentinelTechnicalDisclosure
                              title="Technical details"
                              summaryHint="Historical metadata"
                              defaultOpen={false}
                              items={buildContainmentTechnicalItems(c)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      )}

      {activeTab === "rules" && (
        <Card>
          <CardHeader>
            <CardTitle>Sentinel Weights &amp; Rule Modes</CardTitle>
            <CardDescription>
              Choose whether each detection rule is paused, observing silently,
              or actively applying temporary containments. Switching any rule to
              Enforce mode requires operator step-up confirmation.
            </CardDescription>
          </CardHeader>
          <CardContent className="mt-4 space-y-4">
            <div className="grid gap-2.5 rounded-xl border border-border bg-surface-subtle/70 p-3.5 text-xs sm:grid-cols-3">
              {SENTINEL_RULE_MODES.map((modeKey) => {
                const meta = getRuleModeMeta(modeKey);
                return (
                  <div key={modeKey} className="space-y-1">
                    <Badge size="sm" variant={meta.badgeVariant}>
                      {meta.label}
                    </Badge>
                    <p className="text-fg-secondary">{meta.description}</p>
                  </div>
                );
              })}
            </div>

            {data.rules.map((rule) => {
              const draft = draftOverrides[rule.ruleKey] ?? ruleToDraft(rule);
              const dirty = isRuleDraftDirty(rule, draft);
              const modeMeta = getRuleModeMeta(rule.mode);
              const needsStepUp = requiresEnforceStepUp(rule.mode, draft.mode);
              const actionMeta = getContainmentActionMeta(
                rule.containmentAction,
              );

              return (
                <div
                  key={rule.ruleKey}
                  className="space-y-3 rounded-xl border border-warm-border bg-warm-canvas p-4"
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-fg">
                          {rule.displayName}
                        </span>
                        <Badge size="sm" variant="neutral">
                          {getRuleDomainLabel(rule.domain)}
                        </Badge>
                        <Badge size="sm" variant={modeMeta.badgeVariant} dot>
                          {modeMeta.label}
                        </Badge>
                        {dirty ? (
                          <Badge size="sm" variant="accent">
                            Unsaved changes
                          </Badge>
                        ) : null}
                      </div>

                      <p className="text-xs leading-relaxed text-fg-secondary">
                        {rule.description}
                      </p>
                      <p className="text-xs text-muted">
                        {describeRuleConsequence(rule)}
                      </p>

                      <p className="text-xs text-muted">
                        Key:{" "}
                        <span className="font-mono text-fg-secondary">
                          {rule.ruleKey}
                        </span>{" "}
                        · Weight {rule.weight} · Threshold{" "}
                        {rule.thresholdCount} / {rule.windowMinutes}m · TTL{" "}
                        {rule.containmentTtlMinutes}m · Cooldown{" "}
                        {rule.cooldownMinutes}m
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-end gap-2.5">
                      <div className="w-48">
                        <Select
                          id={`rule-mode-${rule.ruleKey}`}
                          label="Mode"
                          value={draft.mode}
                          onChange={(e) =>
                            updateDraft(rule, {
                              mode: e.target.value as SentinelRuleMode,
                            })
                          }
                        >
                          {SENTINEL_RULE_MODES.map((m) => (
                            <option key={m} value={m}>
                              {getRuleModeMeta(m).optionLabel}
                            </option>
                          ))}
                        </Select>
                      </div>

                      {dirty ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={savingRuleKey !== null}
                          onClick={() => resetDraft(rule.ruleKey)}
                        >
                          Reset
                        </Button>
                      ) : null}

                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        loading={savingRuleKey === rule.ruleKey}
                        disabled={!dirty || savingRuleKey !== null}
                        onClick={() => void handleSaveRule(rule)}
                      >
                        Save rule
                      </Button>
                    </div>
                  </div>

                  {needsStepUp ? (
                    <AlertBanner
                      variant="warning"
                      title="Step-up confirmation required"
                    >
                      <p>
                        Saving {rule.displayName} in Enforce mode enables
                        automatic {actionMeta.label.toLowerCase()} and will
                        prompt for operator re-authentication.
                      </p>
                    </AlertBanner>
                  ) : null}

                  <SentinelTechnicalDisclosure
                    title="Scoring thresholds & technical details"
                    summaryHint="Tune parameters"
                    defaultOpen={false}
                    items={[
                      {
                        label: "Rule key",
                        key: "rule_key",
                        value: rule.ruleKey,
                        mono: true,
                      },
                      {
                        label: "Containment action",
                        key: "containment_action",
                        value: `${actionMeta.label} (${rule.containmentAction})`,
                        mono: true,
                      },
                      {
                        label: "Alert cooldown",
                        key: "cooldown_minutes",
                        value: `${rule.cooldownMinutes} minutes`,
                        mono: true,
                      },
                      {
                        label: "Last updated",
                        key: "updated_at",
                        value: formatShortTimestamp(rule.updatedAt),
                        mono: true,
                      },
                    ]}
                  >
                    <div className="grid gap-3 pt-1 sm:grid-cols-2 lg:grid-cols-4">
                      <Input
                        id={`rule-weight-${rule.ruleKey}`}
                        label="Weight (0-1000)"
                        hint="Contribution to the 0–100 risk score."
                        type="number"
                        min={0}
                        max={1000}
                        value={draft.weight}
                        onChange={(e) =>
                          updateDraft(rule, { weight: e.target.value })
                        }
                      />

                      <Select
                        id={`rule-window-${rule.ruleKey}`}
                        label="Window"
                        hint="Evaluation bucket span."
                        value={String(draft.windowMinutes)}
                        onChange={(e) =>
                          updateDraft(rule, {
                            windowMinutes: Number.parseInt(
                              e.target.value,
                              10,
                            ) as SentinelWindowMinutes,
                          })
                        }
                      >
                        {SENTINEL_WINDOW_MINUTES.map((w) => (
                          <option key={w} value={String(w)}>
                            {w}m
                          </option>
                        ))}
                      </Select>

                      <Input
                        id={`rule-threshold-${rule.ruleKey}`}
                        label="Threshold count"
                        hint="Events in window to trip."
                        type="number"
                        min={1}
                        max={100000}
                        value={draft.thresholdCount}
                        onChange={(e) =>
                          updateDraft(rule, { thresholdCount: e.target.value })
                        }
                      />

                      <Input
                        id={`rule-ttl-${rule.ruleKey}`}
                        label="Containment TTL (m)"
                        hint="Auto-expiry (5–1440m)."
                        type="number"
                        min={5}
                        max={1440}
                        value={draft.containmentTtlMinutes}
                        onChange={(e) =>
                          updateDraft(rule, {
                            containmentTtlMinutes: e.target.value,
                          })
                        }
                      />
                    </div>
                  </SentinelTechnicalDisclosure>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingEnforceRuleKey(null);
          setPendingTriage(null);
        }}
        actionDescription={
          pendingTriage
            ? "Confirm your operator identity before marking a containment as a false positive and suppressing re-triggers."
            : pendingEnforceRule
              ? `Confirm your operator identity before switching "${pendingEnforceRule.displayName}" (${pendingEnforceRule.ruleKey}) into Enforce mode.`
              : "Confirm your operator identity before switching a Gateward Sentinel rule into enforce mode."
        }
        onVerified={async () => {
          const ruleKey = pendingEnforceRuleKey;
          const triage = pendingTriage;
          setStepUpOpen(false);
          setPendingEnforceRuleKey(null);
          setPendingTriage(null);
          if (triage) {
            await handleTriage(triage.containmentId, triage.action, {
              skipStepUpCheck: true,
            });
            return;
          }
          const targetRule = ruleKey
            ? data.rules.find((r) => r.ruleKey === ruleKey)
            : undefined;
          if (targetRule) {
            await handleSaveRule(targetRule, { skipStepUpCheck: true });
          }
        }}
      />
    </div>
  );
}
