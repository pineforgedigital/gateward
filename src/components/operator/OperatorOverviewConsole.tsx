"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import {
  SentinelCommandPanels,
  type SentinelOverviewResponse,
  type SentinelOverviewTab,
} from "@/components/operator/SentinelCommandPanels";
import { SentinelPostureStrip } from "@/components/operator/SentinelPostureStrip";
import { SentinelSubNav } from "@/components/operator/SentinelSubNav";
import { deriveSentinelPosture } from "@/lib/sentinel/presentation";
import type { SentinelSweepResult } from "@/lib/sentinel/watchdogs";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Modal,
  SectionHeader,
  Select,
  Switch,
  Textarea,
  useToast,
} from "@/components/ui";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import type { OperatorOverviewData } from "@/lib/operator/service";
import { getMaintenanceState } from "@/lib/operator/maintenance";
import type {
  AnnouncementLevel,
  SystemSettings,
} from "@/lib/operator/settings";

interface OperatorOverviewConsoleProps {
  initialOverview: OperatorOverviewData;
  serverTime?: string;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function OperatorOverviewConsole({
  initialOverview,
  serverTime,
}: OperatorOverviewConsoleProps) {
  const router = useRouter();
  const toast = useToast();
  const [overview, setOverview] =
    useState<OperatorOverviewData>(initialOverview);
  const [settings, setSettings] = useState<SystemSettings>(
    initialOverview.settings,
  );
  const [nowMs, setNowMs] = useState<number>(() =>
    serverTime ? new Date(serverTime).getTime() : 0,
  );
  const [maintenanceMessageDraft, setMaintenanceMessageDraft] = useState(
    initialOverview.settings.maintenanceMessage ?? "",
  );
  const [countdownSecondsDraft, setCountdownSecondsDraft] = useState("30");
  const [revokeSessionsDraft, setRevokeSessionsDraft] = useState(false);
  const [announcementDraft, setAnnouncementDraft] = useState(
    initialOverview.settings.announcementBanner ?? "",
  );
  const [announcementLevelDraft, setAnnouncementLevelDraft] =
    useState<AnnouncementLevel>(initialOverview.settings.announcementLevel);

  const [savingControl, setSavingControl] = useState<string | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);
  const [confirmMaintenanceOpen, setConfirmMaintenanceOpen] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingStepUpSettings, setPendingStepUpSettings] = useState<{
    key: string;
    payload: {
      maintenance_mode?: boolean;
      maintenance_message?: string | null;
      countdown_seconds?: number;
      maintenance_revoke_sessions?: boolean;
      signups_paused?: boolean;
      guest_uploads_paused?: boolean;
      announcement_banner?: string | null;
      announcement_level?: AnnouncementLevel;
    };
    successTitle: string;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | SentinelOverviewTab>(
    "overview",
  );
  const [sentinelData, setSentinelData] =
    useState<SentinelOverviewResponse | null>(null);
  const [sentinelLoading, setSentinelLoading] = useState(true);
  const [sentinelError, setSentinelError] = useState<string | null>(null);
  const [sentinelSweeping, setSentinelSweeping] = useState(false);
  const sentinelSeqRef = useRef(0);
  const overviewSeqRef = useRef(0);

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

  const maintenanceState = getMaintenanceState(settings, nowMs);
  const remainingCountdownSeconds =
    maintenanceState === "countdown" && settings.maintenanceStartsAt
      ? Math.max(
          0,
          Math.ceil(
            (new Date(settings.maintenanceStartsAt).getTime() - nowMs) / 1000,
          ),
        )
      : 0;

  useEffect(() => {
    if (!settings.maintenanceMode || !settings.maintenanceStartsAt) {
      return;
    }
    const targetMs = new Date(settings.maintenanceStartsAt).getTime();
    if (!Number.isFinite(targetMs) || Date.now() >= targetMs) {
      return;
    }
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= targetMs) {
        window.clearInterval(interval);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [settings.maintenanceMode, settings.maintenanceStartsAt]);

  async function refreshOverview() {
    const seq = ++overviewSeqRef.current;
    try {
      const res = await fetch("/api/operator/overview", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        overview?: OperatorOverviewData;
      } | null;
      if (seq !== overviewSeqRef.current) return;
      if (res.status === 403 && data?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return;
      }
      if (res.ok && data?.ok && data.overview) {
        setOverview(data.overview);
        setSettings(data.overview.settings);
        setNowMs(Date.now());
      }
    } catch {
      // Non-fatal follow-up refresh error must not overwrite settings update confirmation
    }
  }

  async function patchSettings(
    key: string,
    payload: {
      maintenance_mode?: boolean;
      maintenance_message?: string | null;
      countdown_seconds?: number;
      maintenance_revoke_sessions?: boolean;
      signups_paused?: boolean;
      guest_uploads_paused?: boolean;
      announcement_banner?: string | null;
      announcement_level?: AnnouncementLevel;
    },
    successTitle: string,
  ): Promise<boolean> {
    setSavingControl(key);
    setControlError(null);
    try {
      const res = await fetch("/api/operator/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        settings?: SystemSettings;
        error?: string;
        code?: string;
      } | null;
      if (res.status === 403 && data?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator");
        return false;
      }
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpSettings({ key, payload, successTitle });
        setStepUpOpen(true);
        return false;
      }
      if (!res.ok || !data?.ok || !data.settings) {
        throw new Error(data?.error ?? "Unable to update site settings.");
      }

      setSettings(data.settings);
      setNowMs(Date.now());
      setMaintenanceMessageDraft(data.settings.maintenanceMessage ?? "");
      setAnnouncementDraft(data.settings.announcementBanner ?? "");
      setAnnouncementLevelDraft(data.settings.announcementLevel);
      toast.success(successTitle, "Site settings updated and audited.");
      await refreshOverview();
      return true;
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : "Failed to update site settings.",
      );
      return false;
    } finally {
      setSavingControl(null);
    }
  }

  async function handleMaintenanceToggle(next: boolean) {
    if (next) {
      setConfirmMaintenanceOpen(true);
      return;
    }
    const wasCountdown = maintenanceState === "countdown";
    await patchSettings(
      "maintenance_mode",
      { maintenance_mode: false },
      wasCountdown
        ? "Maintenance countdown cancelled"
        : "Maintenance mode disabled",
    );
  }

  async function handleConfirmEnableMaintenance(options?: {
    skipStepUpCheck?: boolean;
  }) {
    if (!options?.skipStepUpCheck) {
      setSavingControl("maintenance_mode");
      setControlError(null);
      try {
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
          return;
        }
        if (!statusRes.ok || !statusData?.ok) {
          throw new Error("Unable to verify operator step-up status.");
        }
        if (!statusData.verified) {
          setStepUpOpen(true);
          return;
        }
      } catch (err) {
        setControlError(
          err instanceof Error
            ? err.message
            : "Unable to verify operator step-up status.",
        );
        return;
      } finally {
        setSavingControl(null);
      }
    }

    const trimmed = maintenanceMessageDraft.trim();
    const parsedCountdown = Number.parseInt(countdownSecondsDraft, 10);
    const countdownValue = Number.isNaN(parsedCountdown)
      ? 30
      : Math.max(0, Math.min(300, parsedCountdown));
    const ok = await patchSettings(
      "maintenance_mode",
      {
        maintenance_mode: true,
        maintenance_message: trimmed.length > 0 ? trimmed : null,
        countdown_seconds: countdownValue,
        maintenance_revoke_sessions: revokeSessionsDraft,
      },
      countdownValue > 0
        ? "Maintenance countdown scheduled"
        : "Maintenance mode enabled",
    );
    if (ok) {
      setConfirmMaintenanceOpen(false);
    }
  }

  async function handleSaveMaintenanceMessage(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = maintenanceMessageDraft.trim();
    await patchSettings(
      "maintenance_message",
      { maintenance_message: trimmed.length > 0 ? trimmed : null },
      "Maintenance message saved",
    );
  }

  async function handleSaveAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = announcementDraft.trim();
    await patchSettings(
      "announcement",
      {
        announcement_banner: trimmed.length > 0 ? trimmed : null,
        announcement_level: announcementLevelDraft,
      },
      trimmed.length > 0
        ? "Announcement banner published"
        : "Announcement banner cleared",
    );
  }

  async function handleClearAnnouncement() {
    setAnnouncementDraft("");
    await patchSettings(
      "announcement_clear",
      { announcement_banner: null },
      "Announcement banner cleared",
    );
  }

  const sentinelPosture = sentinelData
    ? deriveSentinelPosture(sentinelData)
    : null;

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Gateward Sentinel"
        title="Overview & Site Controls"
        description="Monitor platform capacity, enforce emergency kill-switches, and review operator governance activity without exposing plaintext files or keys."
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
          { id: "overview", label: "Overview & Controls", panelId: "sentinel-panel-overview" },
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
          {settings.maintenanceMode && (
        <AlertBanner
          variant="warning"
          title="Maintenance mode is currently active"
        >
          <p>
            Public traffic and non-operator API calls are returning HTTP 503.
            Verified operator sessions remain exempt so you can manage the
            platform and turn maintenance off.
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
              Queue & safety health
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

      {/* Site Kill-Switches & Announcements */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Site controls & announcements</CardTitle>
            <CardDescription>
              Global traffic switches propagate across web and API routes within
              seconds. Settings changes are recorded in the audit log.
            </CardDescription>
          </div>
          {settings.updatedAt && (
            <Badge variant="neutral">
              Updated {formatShortTimestamp(settings.updatedAt)}
            </Badge>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          {controlError && (
            <AlertBanner variant="danger" title="Settings update failed">
              <p>{controlError}</p>
            </AlertBanner>
          )}

          <div className="divide-y divide-border rounded-xl border border-border bg-elevated/30">
            <div className="p-4">
              <Switch
                id="toggle-maintenance-mode"
                checked={settings.maintenanceMode}
                disabled={savingControl !== null}
                onCheckedChange={handleMaintenanceToggle}
                label="Maintenance mode (emergency 503 gate)"
                description="Serve a 503 maintenance notice to all public visitors and normal users while keeping verified operator sessions unlocked."
              />
              {maintenanceState === "countdown" && (
                <AlertBanner
                  variant="warning"
                  title={`Countdown active: ${formatCountdown(remainingCountdownSeconds)}`}
                  className="mt-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p>
                      Active users see a live shutdown warning before 503
                      lockout engages. Verified operator sessions remain
                      exempt.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={savingControl === "maintenance_mode"}
                      disabled={savingControl !== null}
                      onClick={() => void handleMaintenanceToggle(false)}
                    >
                      Cancel Countdown
                    </Button>
                  </div>
                </AlertBanner>
              )}
              {maintenanceState === "active" && (
                <AlertBanner
                  variant="danger"
                  title="Maintenance lockout active (503)"
                  className="mt-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p>
                      Non-operator traffic is receiving HTTP 503 Maintenance
                      Mode. Your verified operator session remains active.
                    </p>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={savingControl === "maintenance_mode"}
                      disabled={savingControl !== null}
                      onClick={() => void handleMaintenanceToggle(false)}
                    >
                      Disable Maintenance Mode
                    </Button>
                  </div>
                </AlertBanner>
              )}
              <form
                onSubmit={handleSaveMaintenanceMessage}
                className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
              >
                <div className="flex-1">
                  <Input
                    id="maintenance-message-input"
                    label="Custom maintenance message"
                    value={maintenanceMessageDraft}
                    onChange={(e) => setMaintenanceMessageDraft(e.target.value)}
                    maxLength={280}
                    placeholder="Gateward is undergoing scheduled maintenance. Please check back shortly."
                  />
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  loading={savingControl === "maintenance_message"}
                  disabled={savingControl !== null}
                >
                  Save message
                </Button>
              </form>
            </div>

            <div className="p-4">
              <Switch
                id="toggle-pause-signups"
                checked={settings.signupsPaused}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "signups_paused",
                    { signups_paused: next },
                    next ? "New signups paused" : "New signups resumed",
                  )
                }
                label="Pause new account signups"
                description="Reject public POST /api/auth/signup requests with HTTP 503 while allowing existing users to sign in."
              />
            </div>

            <div className="p-4">
              <Switch
                id="toggle-pause-guest-uploads"
                checked={settings.guestUploadsPaused}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "guest_uploads_paused",
                    { guest_uploads_paused: next },
                    next
                      ? "Guest uploads paused"
                      : "Guest uploads resumed",
                  )
                }
                label="Pause anonymous & guest uploads"
                description="Block new public File Request submissions and Client Room guest uploads while keeping signed-in senders operational."
              />
            </div>
          </div>

          <form
            onSubmit={handleSaveAnnouncement}
            className="space-y-4 rounded-xl border border-border bg-elevated/30 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-fg">
                  Global announcement banner
                </p>
                <p className="text-xs text-muted">
                  Displayed across the public site and signed-in workspace when
                  non-empty.
                </p>
              </div>
              {settings.announcementBanner && (
                <Badge
                  variant={
                    settings.announcementLevel === "critical"
                      ? "danger"
                      : settings.announcementLevel === "warning"
                        ? "warning"
                        : "info"
                  }
                >
                  Active: {settings.announcementLevel}
                </Badge>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <Textarea
                  id="announcement-banner-input"
                  label="Banner text"
                  rows={2}
                  maxLength={280}
                  value={announcementDraft}
                  onChange={(e) => setAnnouncementDraft(e.target.value)}
                  placeholder="Optional banner notice for visitors and workspace users (max 280 chars)..."
                />
              </div>
              <Select
                id="announcement-level-select"
                label="Severity level"
                value={announcementLevelDraft}
                onChange={(e) =>
                  setAnnouncementLevelDraft(e.target.value as AnnouncementLevel)
                }
              >
                <option value="info">Info (indigo)</option>
                <option value="warning">Warning (amber)</option>
                <option value="critical">Critical (crimson)</option>
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                size="sm"
                loading={savingControl === "announcement"}
                disabled={savingControl !== null}
              >
                Save banner
              </Button>
              {settings.announcementBanner && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={savingControl === "announcement_clear"}
                  disabled={savingControl !== null}
                  onClick={handleClearAnnouncement}
                >
                  Clear banner
                </Button>
              )}
            </div>
          </form>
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

      {/* Maintenance Confirmation Modal */}
      <Modal
        isOpen={confirmMaintenanceOpen}
        onClose={() => {
          if (savingControl === null) setConfirmMaintenanceOpen(false);
        }}
        title="Enable maintenance mode?"
        description="Enabling maintenance mode immediately returns HTTP 503 for all public pages, downloads, uploads, and non-operator API endpoints."
        preventClose={savingControl !== null}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingControl !== null}
              onClick={() => setConfirmMaintenanceOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={savingControl === "maintenance_mode"}
              onClick={() => void handleConfirmEnableMaintenance()}
            >
              Enable maintenance mode
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-fg-secondary">
            Your verified operator session and authentication routes remain
            accessible so you can cancel the countdown or disable maintenance
            mode at any time.
          </p>
          <Input
            id="maintenance-countdown-seconds"
            type="number"
            min={0}
            max={300}
            label="Countdown before 503 lockout (seconds)"
            hint="Default is 30 seconds to warn active users before engagement. Set 0 for immediate 503 lockout (max 300 seconds)."
            value={countdownSecondsDraft}
            onChange={(e) => setCountdownSecondsDraft(e.target.value)}
          />
          <Checkbox
            id="maintenance-revoke-sessions"
            checked={revokeSessionsDraft}
            onChange={(e) => setRevokeSessionsDraft(e.target.checked)}
            label="Revoke non-operator sessions when lockout engages"
            description="Automatically signs out all non-operator users once the countdown completes. Verified operator sessions remain unaffected."
          />
        </div>
      </Modal>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingStepUpSettings(null);
        }}
        actionDescription={
          pendingStepUpSettings
            ? "Confirm your operator identity before applying this site-wide safety setting."
            : "Confirm your operator identity before enabling site-wide Maintenance Mode."
        }
        onVerified={async () => {
          const pending = pendingStepUpSettings;
          setStepUpOpen(false);
          setPendingStepUpSettings(null);
          if (pending) {
            await patchSettings(
              pending.key,
              pending.payload,
              pending.successTitle,
            );
          } else {
            await handleConfirmEnableMaintenance({ skipStepUpCheck: true });
          }
        }}
      />
        </div>
      )}
    </div>
  );
}
