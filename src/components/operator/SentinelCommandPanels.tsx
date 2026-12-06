"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import {
  AlertBanner,
  Badge,
  type BadgeVariant,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  useToast,
} from "@/components/ui";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import type {
  SentinelAlertOutboxRecord,
  SentinelContainment,
  SentinelRuleConfig,
  SentinelRuleMode,
  SentinelWindowMinutes,
} from "@/lib/sentinel/types";
import { SENTINEL_RULE_MODES, SENTINEL_WINDOW_MINUTES } from "@/lib/sentinel/types";
import type {
  SentinelHealthSnapshot,
  SentinelSweepResult,
  SentinelWatchdogStatus,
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
  readonly code?: string;
  readonly error?: string;
}

export type SentinelOverviewTab = "health" | "threats" | "rules";

interface SentinelCommandPanelsProps {
  readonly activeTab: SentinelOverviewTab;
}

function watchdogVariant(status: SentinelWatchdogStatus): BadgeVariant {
  switch (status) {
    case "healthy":
      return "success";
    case "warning":
      return "warning";
    case "degraded":
    case "critical":
      return "danger";
  }
}

function watchdogLabel(status: SentinelWatchdogStatus): string {
  switch (status) {
    case "healthy":
      return "Healthy";
    case "warning":
      return "Warning";
    case "degraded":
      return "Degraded";
    case "critical":
      return "Critical";
  }
}

function ruleModeVariant(mode: SentinelRuleMode): BadgeVariant {
  switch (mode) {
    case "enforce":
      return "danger";
    case "shadow":
      return "warning";
    case "off":
      return "neutral";
  }
}

function containmentStateVariant(state: SentinelContainment["state"]): BadgeVariant {
  switch (state) {
    case "active":
      return "warning";
    case "lifted":
      return "success";
    case "expired":
      return "neutral";
  }
}

function formatWatchdogMetric(
  key: string,
  val: string | number | boolean | null,
): string {
  if (val === null) return "none";
  if (typeof val === "boolean") return val ? "yes" : "no";
  if (typeof val === "number" && key.includes("bytes")) {
    return formatBytes(val);
  }
  return String(val);
}

interface RuleDraft {
  mode: SentinelRuleMode;
  weight: string;
  windowMinutes: SentinelWindowMinutes;
  thresholdCount: string;
  containmentTtlMinutes: string;
}

export function SentinelCommandPanels({
  activeTab,
}: SentinelCommandPanelsProps) {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<SentinelOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [triagingId, setTriagingId] = useState<string | null>(null);
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, RuleDraft>>({});
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingEnforceRuleKey, setPendingEnforceRuleKey] = useState<
    string | null
  >(null);

  const applyOverviewPayload = useCallback((payload: SentinelOverviewResponse) => {
    setData(payload);
    const nextDrafts: Record<string, RuleDraft> = {};
    for (const r of payload.rules) {
      nextDrafts[r.ruleKey] = {
        mode: r.mode,
        weight: String(r.weight),
        windowMinutes: r.windowMinutes,
        thresholdCount: String(r.thresholdCount),
        containmentTtlMinutes: String(r.containmentTtlMinutes),
      };
    }
    setRuleDrafts(nextDrafts);
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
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

      applyOverviewPayload(payload);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load Sentinel data.",
      );
    } finally {
      setLoading(false);
    }
  }, [applyOverviewPayload, router]);

  useEffect(() => {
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
        applyOverviewPayload(payload);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load Sentinel data.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applyOverviewPayload, router]);

  async function handleRunSweep() {
    setSweeping(true);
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
      await loadOverview();
    } catch (err) {
      toast.error(
        "Sweep failed",
        err instanceof Error ? err.message : "Unable to run Sentinel sweep.",
      );
    } finally {
      setSweeping(false);
    }
  }

  async function handleTriage(
    containmentId: string,
    action: "lift" | "confirm_threat" | "false_positive",
  ) {
    setTriagingId(containmentId);
    try {
      const res = await fetch(
        `/api/operator/sentinel/containments/${encodeURIComponent(containmentId)}/triage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to triage containment.");
      }

      toast.success("Containment updated", `Recorded triage action: ${action}.`);
      await loadOverview();
    } catch (err) {
      toast.error(
        "Triage failed",
        err instanceof Error ? err.message : "Unable to update containment.",
      );
    } finally {
      setTriagingId(null);
    }
  }

  async function handleSaveRule(ruleKey: string) {
    const draft = ruleDrafts[ruleKey];
    if (!draft) return;

    const weight = Number.parseInt(draft.weight, 10);
    const thresholdCount = Number.parseInt(draft.thresholdCount, 10);
    const containmentTtlMinutes = Number.parseInt(
      draft.containmentTtlMinutes,
      10,
    );

    if (
      !Number.isFinite(weight) ||
      !Number.isFinite(thresholdCount) ||
      !Number.isFinite(containmentTtlMinutes)
    ) {
      toast.error(
        "Invalid rule values",
        "Weight, threshold, and containment TTL must be whole numbers.",
      );
      return;
    }

    setSavingRuleKey(ruleKey);
    try {
      const res = await fetch("/api/operator/sentinel/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleKey,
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
        setPendingEnforceRuleKey(ruleKey);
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

      toast.success("Rule updated", `${ruleKey} saved (${draft.mode} mode).`);
      await loadOverview();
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

  if (loadError) {
    return (
      <AlertBanner variant="danger" title="Sentinel data unavailable">
        <p>{loadError}</p>
      </AlertBanner>
    );
  }

  if (!data) {
    return null;
  }

  return (
    <div className="space-y-6">
      {activeTab === "health" && (
        <>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <span>System Health &amp; Quota Watchdogs</span>
                    <Badge variant={watchdogVariant(data.health.overallStatus)}>
                      {watchdogLabel(data.health.overallStatus)}
                    </Badge>
                  </CardTitle>
                  <CardDescription>
                    Real-time quota, storage reaper, PostgreSQL pool, worker,
                    and webhook health checks. Last checked{" "}
                    {formatShortTimestamp(data.health.checkedAt)}.
                  </CardDescription>
                </div>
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
            </CardHeader>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            {data.health.checks.map((check) => (
              <Card key={check.id}>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base">{check.name}</CardTitle>
                    <Badge variant={watchdogVariant(check.status)}>
                      {watchdogLabel(check.status)}
                    </Badge>
                  </div>
                  <CardDescription>{check.summary}</CardDescription>
                </CardHeader>
                <CardContent>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    {Object.entries(check.metrics).map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <dt className="truncate text-muted">{k}</dt>
                        <dd className="truncate font-mono font-medium text-fg">
                          {formatWatchdogMetric(k, v)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {activeTab === "threats" && (
        <>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <span>Reversible Containments &amp; Circuit Breaker</span>
                    <Badge
                      variant={
                        data.circuit_breaker.open ? "danger" : "success"
                      }
                    >
                      {data.circuit_breaker.open
                        ? `Circuit open (${data.circuit_breaker.active_count}/${data.circuit_breaker.max_active})`
                        : `Active ${data.circuit_breaker.active_count}/${data.circuit_breaker.max_active}`}
                    </Badge>
                  </CardTitle>
                  <CardDescription>
                    Automated containments trigger only when a tripwire fires
                    and composite risk score reaches 75+, are capped at 24h,
                    and never delete resources or ban accounts permanently.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={sweeping}
                  onClick={() => void handleRunSweep()}
                >
                  Expire &amp; Dispatch
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {data.containments.length === 0 ? (
                <p className="text-sm text-muted">
                  No Sentinel containments recorded.
                </p>
              ) : (
                <div className="space-y-3">
                  {data.containments.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-col gap-3 rounded-lg border border-border bg-canvas px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={containmentStateVariant(c.state)}>
                            {c.state}
                          </Badge>
                          <span className="font-mono text-xs font-semibold text-fg">
                            {c.ruleKey}
                          </span>
                          <span className="text-xs text-muted">
                            {c.actionType} · score {c.riskScore}/100
                          </span>
                        </div>
                        <p className="truncate text-xs text-fg-secondary">
                          Target:{" "}
                          <span className="font-mono">
                            {c.targetType}:{c.targetId.slice(0, 12)}
                          </span>{" "}
                          · Expires {formatShortTimestamp(c.expiresAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {c.state === "active" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={triagingId === c.id}
                            disabled={triagingId !== null}
                            onClick={() => void handleTriage(c.id, "lift")}
                          >
                            Lift
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          loading={triagingId === c.id}
                          disabled={triagingId !== null}
                          onClick={() =>
                            void handleTriage(c.id, "confirm_threat")
                          }
                        >
                          Confirm Threat
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          loading={triagingId === c.id}
                          disabled={triagingId !== null}
                          onClick={() =>
                            void handleTriage(c.id, "false_positive")
                          }
                        >
                          Mark False Positive
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Sentinel Alert Outbox</CardTitle>
              <CardDescription>
                Masked metadata-only alerts deduplicated by cooldown window.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.alerts.length === 0 ? (
                <p className="text-sm text-muted">
                  No Sentinel alerts in outbox.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="flex flex-col gap-1 rounded-lg border border-border px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={
                              alert.severity === "critical" ||
                              alert.severity === "high"
                                ? "danger"
                                : alert.severity === "medium"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {alert.severity}
                          </Badge>
                          <Badge variant="neutral">{alert.channel}</Badge>
                          <Badge
                            variant={
                              alert.status === "sent"
                                ? "success"
                                : alert.status === "failed"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {alert.status}
                          </Badge>
                          {alert.ruleKey && (
                            <span className="font-mono text-fg">
                              {alert.ruleKey}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-fg-secondary">
                          {typeof alert.payload.summary === "string"
                            ? alert.payload.summary
                            : alert.dedupeKey}
                        </p>
                      </div>
                      <span className="shrink-0 text-muted">
                        {formatShortTimestamp(alert.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {activeTab === "rules" && (
        <Card>
          <CardHeader>
            <CardTitle>Sentinel Weights &amp; Rule Modes</CardTitle>
            <CardDescription>
              Tune behavioral scoring weights, evaluation windows, thresholds,
              and modes. All rules default to shadow mode; switching to enforce
              requires Passkey step-up confirmation.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.rules.map((rule) => {
              const draft = ruleDrafts[rule.ruleKey] ?? {
                mode: rule.mode,
                weight: String(rule.weight),
                windowMinutes: rule.windowMinutes,
                thresholdCount: String(rule.thresholdCount),
                containmentTtlMinutes: String(rule.containmentTtlMinutes),
              };
              return (
                <div
                  key={rule.ruleKey}
                  className="space-y-3 rounded-lg border border-border bg-canvas p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-fg">
                          {rule.displayName}
                        </span>
                        <span className="font-mono text-xs text-muted">
                          {rule.ruleKey}
                        </span>
                        <Badge variant={ruleModeVariant(rule.mode)}>
                          {rule.mode}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-fg-secondary">
                        {rule.description} Action:{" "}
                        <span className="font-mono">
                          {rule.containmentAction}
                        </span>
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      loading={savingRuleKey === rule.ruleKey}
                      disabled={savingRuleKey !== null}
                      onClick={() => void handleSaveRule(rule.ruleKey)}
                    >
                      Save rule
                    </Button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <Select
                      id={`rule-mode-${rule.ruleKey}`}
                      label="Mode"
                      value={draft.mode}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.ruleKey]: {
                            ...draft,
                            mode: e.target.value as SentinelRuleMode,
                          },
                        }))
                      }
                    >
                      {SENTINEL_RULE_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </Select>

                    <Input
                      id={`rule-weight-${rule.ruleKey}`}
                      label="Weight (0-1000)"
                      type="number"
                      min={0}
                      max={1000}
                      value={draft.weight}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.ruleKey]: { ...draft, weight: e.target.value },
                        }))
                      }
                    />

                    <Select
                      id={`rule-window-${rule.ruleKey}`}
                      label="Window"
                      value={String(draft.windowMinutes)}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.ruleKey]: {
                            ...draft,
                            windowMinutes: Number.parseInt(
                              e.target.value,
                              10,
                            ) as SentinelWindowMinutes,
                          },
                        }))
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
                      type="number"
                      min={1}
                      max={100000}
                      value={draft.thresholdCount}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.ruleKey]: {
                            ...draft,
                            thresholdCount: e.target.value,
                          },
                        }))
                      }
                    />

                    <Input
                      id={`rule-ttl-${rule.ruleKey}`}
                      label="Containment TTL (m)"
                      type="number"
                      min={5}
                      max={1440}
                      value={draft.containmentTtlMinutes}
                      onChange={(e) =>
                        setRuleDrafts((prev) => ({
                          ...prev,
                          [rule.ruleKey]: {
                            ...draft,
                            containmentTtlMinutes: e.target.value,
                          },
                        }))
                      }
                    />
                  </div>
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
        }}
        actionDescription="Confirm your operator identity before switching a Gateward Sentinel rule into enforce mode."
        onVerified={async () => {
          const ruleKey = pendingEnforceRuleKey;
          setStepUpOpen(false);
          setPendingEnforceRuleKey(null);
          if (ruleKey) {
            await handleSaveRule(ruleKey);
          }
        }}
      />
    </div>
  );
}
