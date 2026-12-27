"use client";

import type { SentinelOverviewResponse, SentinelOverviewTab } from "@/components/operator/SentinelCommandPanels";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  ShieldIcon,
} from "@/components/ui";
import { formatShortTimestamp } from "@/lib/operator/format";
import { deriveSentinelPosture } from "@/lib/sentinel/presentation";

interface SentinelPostureStripProps {
  readonly data: SentinelOverviewResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly activeTab: "overview" | SentinelOverviewTab;
  readonly onSelectTab: (tab: "overview" | SentinelOverviewTab) => void;
  readonly onRefresh: () => void;
  readonly onRunSweep: () => void;
  readonly sweeping: boolean;
}

export function SentinelPostureStrip({
  data,
  loading,
  error,
  activeTab,
  onSelectTab,
  onRefresh,
  onRunSweep,
  sweeping,
}: SentinelPostureStripProps) {
  if (error && !data) {
    return (
      <section aria-label="Gateward Sentinel posture summary">
        <AlertBanner
          variant="warning"
          title="Sentinel live posture temporarily unavailable"
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onRefresh}
            >
              Retry
            </Button>
          }
        >
          <p>{error}</p>
        </AlertBanner>
      </section>
    );
  }

  if (loading && !data) {
    return (
      <section aria-label="Gateward Sentinel posture summary">
        <Card padding="sm" variant="subtle">
          <CardContent>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
              <div className="flex items-center gap-2">
                <ShieldIcon className="h-4 w-4 text-accent" />
                <span>Checking Gateward Sentinel posture...</span>
              </div>
              <Badge variant="neutral">Loading</Badge>
            </div>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (!data) {
    return null;
  }

  const posture = deriveSentinelPosture(data);
  const cardVariant =
    posture.level === "action_required"
      ? "danger"
      : posture.level === "attention"
        ? "warning"
        : "default";

  const tileBaseClasses =
    "flex flex-col justify-between rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer gw-card-lift";
  const tileStateClasses = (selected: boolean) =>
    selected
      ? "border-accent/50 bg-accent-soft/50 ring-1 ring-inset ring-accent/20"
      : "border-border bg-canvas hover:border-border-strong hover:bg-surface";

  const healthyChecksCount = Math.max(
    0,
    posture.totalChecks - posture.unhealthyChecks - posture.warningChecks,
  );

  return (
    <section aria-label="Gateward Sentinel posture summary">
      <Card padding="sm" variant={cardVariant}>
        <CardContent className="space-y-3.5">
          {error ? (
            <AlertBanner
              variant="warning"
              title="Showing last loaded Sentinel snapshot"
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onRefresh}
                >
                  Retry
                </Button>
              }
            >
              <p>{error}</p>
            </AlertBanner>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldIcon className="h-4 w-4 shrink-0 text-accent" />
                <span className="font-display text-sm font-semibold text-fg">
                  Sentinel posture
                </span>
                <Badge variant={posture.badgeVariant} dot>
                  {posture.label}
                </Badge>
                <span className="text-xs tabular-nums text-muted">
                  Checked {formatShortTimestamp(data.health.checkedAt)}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-fg-secondary">
                {posture.summary}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={loading}
                loadingLabel="Refreshing..."
                disabled={loading || sweeping}
                onClick={onRefresh}
              >
                Refresh
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={sweeping}
                loadingLabel="Sweeping..."
                disabled={loading || sweeping}
                onClick={onRunSweep}
              >
                Run sweep
              </Button>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <button
              type="button"
              onClick={() => onSelectTab("health")}
              className={`${tileBaseClasses} ${tileStateClasses(activeTab === "health")}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-secondary">
                  System watchdogs
                </span>
                <Badge
                  size="sm"
                  variant={
                    posture.unhealthyChecks > 0
                      ? "danger"
                      : posture.warningChecks > 0
                        ? "warning"
                        : "success"
                  }
                >
                  {healthyChecksCount}/{posture.totalChecks} healthy
                </Badge>
              </div>
              <p className="mt-1.5 text-xs text-muted">
                {posture.unhealthyChecks > 0
                  ? `${posture.unhealthyChecks} degraded or critical check(s)`
                  : posture.warningChecks > 0
                    ? `${posture.warningChecks} check(s) in warning`
                    : "Email, storage, DB, workers, webhooks normal"}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onSelectTab("threats")}
              className={`${tileBaseClasses} ${tileStateClasses(activeTab === "threats")}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-secondary">
                  Active containments
                </span>
                <Badge
                  size="sm"
                  variant={
                    posture.circuitOpen
                      ? "danger"
                      : posture.activeContainments > 0
                        ? "warning"
                        : "neutral"
                  }
                >
                  {posture.activeContainments}/{posture.maxContainments}
                </Badge>
              </div>
              <p className="mt-1.5 text-xs text-muted">
                {posture.circuitOpen
                  ? "Circuit breaker open — new pauses halted"
                  : posture.activeContainments > 0
                    ? "Temporary safeguards active (click to triage)"
                    : "Automatic guardrails standing by"}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onSelectTab("threats")}
              className={`${tileBaseClasses} ${tileStateClasses(activeTab === "threats")}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-secondary">
                  Alert outbox
                </span>
                <Badge
                  size="sm"
                  variant={
                    posture.failedAlerts > 0
                      ? "danger"
                      : posture.pendingAlerts > 0
                        ? "warning"
                        : "success"
                  }
                >
                  {posture.failedAlerts > 0
                    ? `${posture.failedAlerts} failed`
                    : posture.pendingAlerts > 0
                      ? `${posture.pendingAlerts} queued`
                      : "All clear"}
                </Badge>
              </div>
              <p className="mt-1.5 text-xs text-muted">
                {posture.totalAlerts === 0
                  ? "No recent masked alerts logged"
                  : `${posture.totalAlerts} recent masked alert(s) in outbox`}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onSelectTab("rules")}
              className={`${tileBaseClasses} ${tileStateClasses(activeTab === "rules")}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg-secondary">
                  Rule protection modes
                </span>
                <Badge
                  size="sm"
                  variant={posture.enforcingRules > 0 ? "accent" : "neutral"}
                >
                  {posture.enforcingRules} enforce
                </Badge>
              </div>
              <p className="mt-1.5 text-xs text-muted">
                {posture.enforcingRules} enforcing · {posture.shadowRules}{" "}
                observing (shadow) · {posture.offRules} off
              </p>
            </button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
