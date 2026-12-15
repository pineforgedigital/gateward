"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  SentinelCommandPanels,
  type SentinelOverviewResponse,
  type SentinelOverviewTab,
} from "@/components/operator/SentinelCommandPanels";
import { SentinelPostureStrip } from "@/components/operator/SentinelPostureStrip";
import { SentinelSubNav } from "@/components/operator/SentinelSubNav";
import {
  AlertBanner,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SectionHeader,
  useToast,
} from "@/components/ui";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import { getMaintenanceState } from "@/lib/operator/maintenance";
import type { OperatorOverviewData } from "@/lib/operator/service";
import { deriveSentinelPosture } from "@/lib/sentinel/presentation";
import type { SentinelSweepResult } from "@/lib/sentinel/watchdogs";

interface OperatorOverviewConsoleProps {
  initialOverview: OperatorOverviewData;
  serverTime?: string;
}

export function OperatorOverviewConsole({
  initialOverview,
  serverTime,
}: OperatorOverviewConsoleProps) {
  const router = useRouter();
  const toast = useToast();
  const overview = initialOverview;
  const settings = initialOverview.settings;
  const [referenceMs] = useState<number>(() =>
    serverTime ? new Date(serverTime).getTime() : 0,
  );

  const [activeTab, setActiveTab] = useState<"overview" | SentinelOverviewTab>(
    "overview",
  );
  const [sentinelData, setSentinelData] =
    useState<SentinelOverviewResponse | null>(null);
  const [sentinelLoading, setSentinelLoading] = useState(true);
  const [sentinelError, setSentinelError] = useState<string | null>(null);
  const [sentinelSweeping, setSentinelSweeping] = useState(false);
  const sentinelSeqRef = useRef(0);

  const loadSentinelOverview = useCallback(async () => {
    const seq = ++sentinelSeqRef.current;
    setSentinelLoading(true);
    setSentinelError(null);
    try {
      const res = await fetch("/api/operator/sentinel/overview", {
        cache: "no-store",
      });
      const payload = (await res
        .json()
        .catch(() => null)) as SentinelOverviewResponse | null;
      if (seq !== sentinelSeqRef.current) return;

      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load Sentinel telemetry.");
      }
      setSentinelData(payload);
    } catch (err) {
      if (seq !== sentinelSeqRef.current) return;
      setSentinelError(
        err instanceof Error ? err.message : "Failed to load Sentinel data.",
      );
    } finally {
      if (seq === sentinelSeqRef.current) {
        setSentinelLoading(false);
      }
    }
  }, [router]);

  useEffect(() => {
    const seq = ++sentinelSeqRef.current;
    let cancelled = false;
    void fetch("/api/operator/sentinel/overview", { cache: "no-store" })
      .then(async (res) => {
        const payload = (await res
          .json()
          .catch(() => null)) as SentinelOverviewResponse | null;
        if (cancelled || seq !== sentinelSeqRef.current) return;
        if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
          router.push("/operator/unlock?next=%2Foperator");
          return;
        }
        if (!res.ok || !payload?.ok) {
          throw new Error(
            payload?.error ?? "Unable to load Sentinel telemetry.",
          );
        }
        setSentinelData(payload);
      })
      .catch((err) => {
        if (!cancelled && seq === sentinelSeqRef.current) {
          setSentinelError(
            err instanceof Error ? err.message : "Failed to load Sentinel data.",
          );
        }
      })
      .finally(() => {
        if (!cancelled && seq === sentinelSeqRef.current) {
          setSentinelLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [router]);

  async function handleRunSentinelSweep() {
    setSentinelSweeping(true);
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
      await loadSentinelOverview();
    } catch (err) {
      toast.error(
        "Sweep failed",
        err instanceof Error ? err.message : "Unable to run Sentinel sweep.",
      );
    } finally {
      setSentinelSweeping(false);
    }
  }

  const maintenanceState = getMaintenanceState(settings, referenceMs);
  const activeGateLabels: string[] = [];
  if (settings.signupsPaused) activeGateLabels.push("Signups paused");
  if (settings.guestUploadsPaused) activeGateLabels.push("Guest uploads paused");
  if (settings.workspaceWritesPaused)
    activeGateLabels.push("Workspace writes paused");
  if (settings.apiKeysPaused) activeGateLabels.push("API keys paused");
  if (settings.nonCriticalEmailsPaused)
    activeGateLabels.push("Non-critical emails paused");
  if (settings.powStrictMode) activeGateLabels.push("Strict PoW (+4 bits)");

  const sentinelPosture = sentinelData
    ? deriveSentinelPosture(sentinelData)
    : null;

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Gateward Sentinel"
        title="Platform Overview"
        description="Monitor platform capacity, live Sentinel watchdogs, and recent operator governance activity without exposing plaintext files or keys."
      />

      <SentinelPostureStrip
        data={sentinelData}
        loading={sentinelLoading}
        error={sentinelError}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onRefresh={() => void loadSentinelOverview()}
        onRunSweep={() => void handleRunSentinelSweep()}
        sweeping={sentinelSweeping}
      />

      <SentinelSubNav
        mode="tabs"
        tabIdPrefix="sentinel-tab"
        ariaLabel="Gateward Sentinel sections"
        activeId={activeTab}
        onSelect={(id) =>
          setActiveTab(id as "overview" | SentinelOverviewTab)
        }
        items={[
          { id: "overview", label: "Overview", panelId: "sentinel-panel-overview" },
          {
            id: "health",
            label: "Health & Quotas",
            panelId: "sentinel-panel-command",
            badge:
              sentinelPosture &&
              (sentinelPosture.unhealthyChecks > 0 ||
                sentinelPosture.warningChecks > 0) ? (
                <Badge
                  size="sm"
                  variant={
                    sentinelPosture.unhealthyChecks > 0 ? "danger" : "warning"
                  }
                >
                  {sentinelPosture.unhealthyChecks > 0
                    ? "Action"
                    : "Attention"}
                </Badge>
              ) : undefined,
          },
          {
            id: "threats",
            label: "Threats & Containments",
            panelId: "sentinel-panel-command",
            badge:
              sentinelPosture &&
              (sentinelPosture.activeContainments > 0 ||
                sentinelPosture.failedAlerts > 0 ||
                sentinelPosture.pendingAlerts > 0) ? (
                <Badge
                  size="sm"
                  variant={
                    sentinelPosture.circuitOpen ||
                    sentinelPosture.failedAlerts > 0
                      ? "danger"
                      : "warning"
                  }
                >
                  {sentinelPosture.activeContainments +
                    sentinelPosture.failedAlerts +
                    sentinelPosture.pendingAlerts}
                </Badge>
              ) : undefined,
          },
          {
            id: "history",
            label: "Activity & History",
            panelId: "sentinel-panel-command",
          },
          {
            id: "rules",
            label: "Weights & Rules",
            panelId: "sentinel-panel-command",
            badge:
              sentinelPosture && sentinelPosture.enforcingRules > 0 ? (
                <Badge size="sm" variant="accent">
                  {sentinelPosture.enforcingRules} enforce
                </Badge>
              ) : undefined,
          },
        ]}
      />

      <div
        id="sentinel-panel-command"
        role="tabpanel"
        aria-labelledby={
          activeTab !== "overview" ? `sentinel-tab-${activeTab}` : undefined
        }
        className={activeTab === "overview" ? "hidden" : undefined}
      >
        <SentinelCommandPanels
          activeTab={activeTab === "overview" ? "rules" : activeTab}
          overview={sentinelData}
          loading={sentinelLoading}
          loadError={sentinelError}
          sweeping={sentinelSweeping}
          onRefresh={loadSentinelOverview}
          onRunSweep={handleRunSentinelSweep}
        />
      </div>

      {activeTab === "overview" && (
        <div
          id="sentinel-panel-overview"
          role="tabpanel"
          aria-labelledby="sentinel-tab-overview"
          className="space-y-8"
        >
          {maintenanceState !== "off" && (
            <AlertBanner
              variant={maintenanceState === "active" ? "warning" : "info"}
              title={
                maintenanceState === "active"
                  ? `Maintenance mode is currently active (${settings.maintenanceScope})`
                  : maintenanceState === "countdown"
                    ? "Maintenance countdown is active"
                    : "Planned maintenance window is scheduled"
              }
            >
              <p>
                Verified operator sessions remain exempt.{" "}
                <Link
                  href="/operator/controls"
                  className="font-semibold underline underline-offset-2"
                >
                  Manage in Site Controls
                </Link>
              </p>
            </AlertBanner>
          )}

          {/* Platform KPI Strip */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardContent>
                <p className="text-xs font-medium text-muted">Registered users</p>
                <p className="mt-1 text-2xl font-semibold text-fg">
                  {overview.platform.total_users}
                </p>
                <p className="mt-1 text-xs text-muted">
                  +{overview.platform.signups_24h} in 24h · +
                  {overview.platform.signups_7d} in 7d
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <p className="text-xs font-medium text-muted">Effective plan split</p>
                <p className="mt-1 text-lg font-semibold text-fg">
                  {overview.platform.users_by_plan.free} Free ·{" "}
                  {overview.platform.users_by_plan.pro} Pro ·{" "}
                  {overview.platform.users_by_plan.team} Team
                </p>
                <p className="mt-1 text-xs text-muted">
                  Includes active operator plan overrides
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <p className="text-xs font-medium text-muted">
                  Active ciphertext usage
                </p>
                <p className="mt-1 text-2xl font-semibold text-fg">
                  {formatBytes(overview.platform.active_storage_bytes)}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {overview.platform.active_transfers} links ·{" "}
                  {overview.platform.active_dropboxes} file requests ·{" "}
                  {overview.platform.active_rooms} rooms
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <p className="text-xs font-medium text-muted">
                  Queue &amp; safety health
                </p>
                <p className="mt-1 text-2xl font-semibold text-fg">
                  {overview.counts.open_reports} open reports
                </p>
                <p className="mt-1 text-xs text-muted">
                  {overview.counts.pending_jobs} pending ·{" "}
                  {overview.counts.failed_jobs} retrying ·{" "}
                  {overview.counts.dead_letter_jobs} dead-letter jobs
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Live Site Controls Summary Card */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Site controls &amp; availability summary</CardTitle>
                <CardDescription>
                  Read-only status of maintenance windows, public/workspace traffic gates, and active announcements.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/operator/sandbox"
                  className="inline-flex items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/40"
                >
                  Sandbox Preview
                </Link>
                <Link
                  href="/operator/controls"
                  className="inline-flex items-center rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-fg hover:opacity-90"
                >
                  Manage Site Controls
                </Link>
              </div>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-elevated/30 p-3.5">
                <p className="text-xs font-medium text-muted">Maintenance state</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <Badge
                    variant={
                      maintenanceState === "active"
                        ? "danger"
                        : maintenanceState === "countdown" ||
                            maintenanceState === "scheduled"
                          ? "warning"
                          : "success"
                    }
                  >
                    {maintenanceState === "off" ? "Operational" : maintenanceState}
                  </Badge>
                  {maintenanceState !== "off" && (
                    <span className="text-xs text-fg-secondary">
                      ({settings.maintenanceScope})
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-elevated/30 p-3.5">
                <p className="text-xs font-medium text-muted">Traffic gates</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {activeGateLabels.length === 0 ? (
                    <Badge variant="success">All traffic gates open</Badge>
                  ) : (
                    activeGateLabels.map((label) => (
                      <Badge key={label} variant="warning">
                        {label}
                      </Badge>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-elevated/30 p-3.5">
                <p className="text-xs font-medium text-muted">Announcement banner</p>
                <div className="mt-1.5">
                  {settings.announcementBanner ? (
                    <p className="truncate text-xs font-medium text-fg">
                      [{settings.announcementLevel} · {settings.announcementAudience}]{" "}
                      {settings.announcementBanner}
                    </p>
                  ) : (
                    <span className="text-xs text-muted">No active banner</span>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Top Storage Consumers Watchlist */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Top storage &amp; R2 usage watchlist</CardTitle>
                <CardDescription>
                  Metadata-only ranking of active accounts consuming the most
                  encrypted object storage right now.
                </CardDescription>
              </div>
              <Link
                href="/operator/users"
                className="text-xs font-medium text-accent hover:underline"
              >
                Manage users
              </Link>
            </CardHeader>
            <CardContent>
              {overview.top_storage_users.length === 0 ? (
                <p className="text-xs text-muted">
                  No active encrypted storage is currently occupied.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {overview.top_storage_users.map((consumer) => (
                    <div
                      key={consumer.user_id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-medium text-fg">
                            {consumer.email}
                          </span>
                          <Badge variant="neutral" size="sm">
                            {consumer.effective_plan_tier}
                          </Badge>
                        </div>
                        <p className="text-muted">
                          {consumer.active_transfers} active transfer
                          {consumer.active_transfers === 1 ? "" : "s"} ·{" "}
                          {consumer.active_rooms} active room
                          {consumer.active_rooms === 1 ? "" : "s"}
                        </p>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-fg">
                        {formatBytes(consumer.active_storage_bytes)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Reaper Backlog & Quick Links */}
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Expiration reaper backlog</CardTitle>
                <CardDescription>
                  Expired resources waiting for the background worker cleanup sweep.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-fg-secondary">
                    Unpurged expired transfers
                  </span>
                  <span className="font-semibold text-fg">
                    {overview.counts.unpurged_expired_transfers}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-fg-secondary">Unpurged expired rooms</span>
                  <span className="font-semibold text-fg">
                    {overview.counts.unpurged_expired_rooms}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-fg-secondary">
                    Actioned / dismissed reports
                  </span>
                  <span className="font-semibold text-fg">
                    {overview.counts.actioned_reports} /{" "}
                    {overview.counts.dismissed_reports}
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle>Recent operator activity</CardTitle>
                  <CardDescription>
                    Latest governance actions recorded on the audit chain.
                  </CardDescription>
                </div>
                <Link
                  href="/operator/audit"
                  className="text-xs font-medium text-accent hover:underline"
                >
                  View full log
                </Link>
              </CardHeader>
              <CardContent>
                {overview.recent_audit.length === 0 ? (
                  <p className="text-xs text-muted">
                    No operator actions recorded yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {overview.recent_audit.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex items-center justify-between gap-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono text-fg">
                            {entry.event_type}
                          </p>
                          <p className="truncate text-muted">
                            Target: {entry.target_id ?? "—"}
                          </p>
                        </div>
                        <span className="shrink-0 text-muted">
                          {formatShortTimestamp(entry.created_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
