"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
import { AnnouncementBanner } from "@/components/shared/AnnouncementBanner";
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
  ExternalLinkIcon,
  Input,
  Modal,
  SectionHeader,
  Select,
  Switch,
  Textarea,
  useToast,
} from "@/components/ui";
import { formatShortTimestamp } from "@/lib/operator/format";
import { getMaintenanceState, type MaintenanceScope } from "@/lib/operator/maintenance";
import type { UpdateSystemSettingsInput } from "@/lib/operator/service";
import type {
  AnnouncementAudience,
  AnnouncementLevel,
  SystemSettings,
} from "@/lib/operator/settings";

interface OperatorSiteControlsBillingMode {
  openBetaEnabled: boolean;
  explicitBetaEnvFlag: boolean;
  stripeConfigured: boolean;
  devSimulatorEnabled: boolean;
}

interface OperatorSiteControlsConsoleProps {
  initialSettings: SystemSettings;
  billingMode?: OperatorSiteControlsBillingMode;
  serverTime?: string;
}

const MESSAGE_PRESETS = [
  {
    label: "Planned upgrade",
    text: "Gateward is undergoing a planned platform upgrade. Existing encrypted links and keys remain untouched.",
  },
  {
    label: "Database maintenance",
    text: "Database maintenance is in progress to keep transfers fast and reliable. Please check back shortly.",
  },
  {
    label: "Emergency incident",
    text: "Gateward is temporarily restricted while our team investigates an operational issue. Existing encrypted payloads remain safe.",
  },
] as const;

type PendingStepUpAction =
  | {
      kind: "patch";
      key: string;
      payload: UpdateSystemSettingsInput;
      successTitle: string;
    }
  | { kind: "confirm_enable_maintenance" }
  | { kind: "revoke_all_sessions"; reason: string }
  | { kind: "resume_normal" };

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatScopeLabel(scope: MaintenanceScope): string {
  switch (scope) {
    case "full":
      return "Full site lockout (503)";
    case "read_only":
      return "Read-only / drain mode";
    case "workspace_only":
      return "Workspace only (/app & APIs)";
  }
}

export function OperatorSiteControlsConsole({
  initialSettings,
  billingMode,
  serverTime,
}: OperatorSiteControlsConsoleProps) {
  const router = useRouter();
  const toast = useToast();

  const [settings, setSettings] = useState<SystemSettings>(initialSettings);
  const [nowMs, setNowMs] = useState<number>(() =>
    serverTime ? new Date(serverTime).getTime() : Date.now(),
  );

  // Maintenance drafts
  const [scopeDraft, setScopeDraft] = useState<MaintenanceScope>(
    initialSettings.maintenanceScope,
  );
  const [maintenanceMessageDraft, setMaintenanceMessageDraft] = useState(
    initialSettings.maintenanceMessage ?? "",
  );
  const [countdownSecondsDraft, setCountdownSecondsDraft] = useState("30");
  const [modalScopeDraft, setModalScopeDraft] = useState<MaintenanceScope>(
    initialSettings.maintenanceScope,
  );
  const [modalEtaMinutesDraft, setModalEtaMinutesDraft] = useState("");
  const [modalAutoEndDraft, setModalAutoEndDraft] = useState(false);
  const [revokeSessionsDraft, setRevokeSessionsDraft] = useState(false);

  // Calendar schedule drafts
  const [scheduleStartDraft, setScheduleStartDraft] = useState(() =>
    isoToLocalInput(initialSettings.maintenanceStartsAt),
  );
  const [scheduleEndDraft, setScheduleEndDraft] = useState(() =>
    isoToLocalInput(initialSettings.maintenanceEndsAt),
  );
  const [warningSecondsDraft, setWarningSecondsDraft] = useState(
    String(initialSettings.maintenanceWarningSeconds),
  );
  const [scheduleAutoEndDraft, setScheduleAutoEndDraft] = useState(
    initialSettings.maintenanceAutoEnd,
  );

  // Announcement drafts
  const [announcementDraft, setAnnouncementDraft] = useState(
    initialSettings.announcementBanner ?? "",
  );
  const [announcementLevelDraft, setAnnouncementLevelDraft] =
    useState<AnnouncementLevel>(initialSettings.announcementLevel);
  const [announcementAudienceDraft, setAnnouncementAudienceDraft] =
    useState<AnnouncementAudience>(initialSettings.announcementAudience);
  const [ctaLabelDraft, setCtaLabelDraft] = useState(
    initialSettings.announcementCtaLabel ?? "",
  );
  const [ctaHrefDraft, setCtaHrefDraft] = useState(
    initialSettings.announcementCtaHref ?? "",
  );
  const [announcementExpiresDraft, setAnnouncementExpiresDraft] = useState(() =>
    isoToLocalInput(initialSettings.announcementExpiresAt),
  );

  // UI & modal state
  const [savingControl, setSavingControl] = useState<string | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);
  const [confirmMaintenanceOpen, setConfirmMaintenanceOpen] = useState(false);
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [revokeReasonDraft, setRevokeReasonDraft] = useState("");
  const [resumeModalOpen, setResumeModalOpen] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingStepUpAction, setPendingStepUpAction] =
    useState<PendingStepUpAction | null>(null);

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

  function syncDraftsFromSettings(next: SystemSettings) {
    setScopeDraft(next.maintenanceScope);
    setModalScopeDraft(next.maintenanceScope);
    setMaintenanceMessageDraft(next.maintenanceMessage ?? "");
    setScheduleStartDraft(isoToLocalInput(next.maintenanceStartsAt));
    setScheduleEndDraft(isoToLocalInput(next.maintenanceEndsAt));
    setWarningSecondsDraft(String(next.maintenanceWarningSeconds));
    setScheduleAutoEndDraft(next.maintenanceAutoEnd);
    setAnnouncementDraft(next.announcementBanner ?? "");
    setAnnouncementLevelDraft(next.announcementLevel);
    setAnnouncementAudienceDraft(next.announcementAudience);
    setCtaLabelDraft(next.announcementCtaLabel ?? "");
    setCtaHrefDraft(next.announcementCtaHref ?? "");
    setAnnouncementExpiresDraft(isoToLocalInput(next.announcementExpiresAt));
  }

  async function patchSettings(
    key: string,
    payload: UpdateSystemSettingsInput,
    successTitle: string,
    options?: { skipStepUpCheck?: boolean },
  ): Promise<boolean> {
    setSavingControl(key);
    setControlError(null);
    try {
      const requiresStepUp =
        payload.maintenance_mode !== undefined ||
        payload.maintenance_scope !== undefined ||
        payload.maintenance_starts_at !== undefined ||
        payload.maintenance_ends_at !== undefined ||
        payload.maintenance_auto_end !== undefined ||
        payload.signups_paused !== undefined ||
        payload.guest_uploads_paused !== undefined ||
        payload.workspace_writes_paused !== undefined ||
        payload.api_keys_paused !== undefined ||
        payload.non_critical_emails_paused !== undefined ||
        payload.pow_strict_mode !== undefined;

      if (requiresStepUp && !options?.skipStepUpCheck) {
        const verified = await ensureStepUpReady();
        if (!verified) {
          setPendingStepUpAction({ kind: "patch", key, payload, successTitle });
          setStepUpOpen(true);
          return false;
        }
      }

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
        router.push("/operator/unlock?next=%2Foperator%2Fcontrols");
        return false;
      }
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "patch", key, payload, successTitle });
        setStepUpOpen(true);
        return false;
      }
      if (!res.ok || !data?.ok || !data.settings) {
        throw new Error(data?.error ?? "Unable to update site settings.");
      }

      setSettings(data.settings);
      setNowMs(Date.now());
      syncDraftsFromSettings(data.settings);
      toast.success(successTitle, "Site controls updated and audited.");
      router.refresh();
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
      router.push("/operator/unlock?next=%2Foperator%2Fcontrols");
      return false;
    }
    if (!statusRes.ok || !statusData?.ok) {
      throw new Error("Unable to verify operator step-up status.");
    }
    return Boolean(statusData.verified);
  }

  async function handleMaintenanceToggle(next: boolean) {
    if (next) {
      setModalScopeDraft(settings.maintenanceScope);
      setConfirmMaintenanceOpen(true);
      return;
    }
    const wasCountdownOrScheduled =
      maintenanceState === "countdown" || maintenanceState === "scheduled";
    await patchSettings(
      "maintenance_mode",
      { maintenance_mode: false },
      wasCountdownOrScheduled
        ? "Maintenance schedule cancelled"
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
        const verified = await ensureStepUpReady();
        if (!verified) {
          setPendingStepUpAction({ kind: "confirm_enable_maintenance" });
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
    const etaMins = Number.parseInt(modalEtaMinutesDraft, 10);
    const endsAtIso =
      !Number.isNaN(etaMins) && etaMins > 0
        ? new Date(
            Date.now() + (countdownValue + etaMins * 60) * 1000,
          ).toISOString()
        : null;

    const ok = await patchSettings(
      "maintenance_mode",
      {
        maintenance_mode: true,
        maintenance_scope: modalScopeDraft,
        maintenance_message: trimmed.length > 0 ? trimmed : null,
        countdown_seconds: countdownValue,
        maintenance_ends_at: endsAtIso,
        maintenance_auto_end: Boolean(endsAtIso && modalAutoEndDraft),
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

  async function handleScheduleWindowSubmit(e: React.FormEvent) {
    e.preventDefault();
    const startsAtIso = localInputToIso(scheduleStartDraft);
    if (!startsAtIso) {
      setControlError("Select a valid future start date and time.");
      return;
    }
    const endsAtIso = scheduleEndDraft ? localInputToIso(scheduleEndDraft) : null;
    if (scheduleEndDraft && !endsAtIso) {
      setControlError("Invalid end date/time.");
      return;
    }
    const parsedWarning = Number.parseInt(warningSecondsDraft, 10);
    const warningSec = Number.isNaN(parsedWarning)
      ? 300
      : Math.max(0, Math.min(3600, parsedWarning));
    const trimmedMsg = maintenanceMessageDraft.trim();

    await patchSettings(
      "maintenance_schedule",
      {
        maintenance_mode: true,
        maintenance_scope: scopeDraft,
        maintenance_message: trimmedMsg.length > 0 ? trimmedMsg : null,
        maintenance_starts_at: startsAtIso,
        maintenance_ends_at: endsAtIso,
        maintenance_auto_end: Boolean(endsAtIso && scheduleAutoEndDraft),
        maintenance_warning_seconds: warningSec,
      },
      "Maintenance window scheduled",
    );
  }

  async function handleSaveAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = announcementDraft.trim();
    const trimmedLabel = ctaLabelDraft.trim();
    const trimmedHref = ctaHrefDraft.trim();
    const expiresIso = announcementExpiresDraft
      ? localInputToIso(announcementExpiresDraft)
      : null;

    await patchSettings(
      "announcement",
      {
        announcement_banner: trimmed.length > 0 ? trimmed : null,
        announcement_level: announcementLevelDraft,
        announcement_audience: announcementAudienceDraft,
        announcement_cta_label: trimmedLabel.length > 0 ? trimmedLabel : null,
        announcement_cta_href: trimmedHref.length > 0 ? trimmedHref : null,
        announcement_expires_at: expiresIso,
      },
      trimmed.length > 0
        ? "Announcement banner published"
        : "Announcement banner cleared",
    );
  }

  async function handleClearAnnouncement() {
    setAnnouncementDraft("");
    setCtaLabelDraft("");
    setCtaHrefDraft("");
    setAnnouncementExpiresDraft("");
    await patchSettings(
      "announcement_clear",
      {
        announcement_banner: null,
        announcement_cta_label: null,
        announcement_cta_href: null,
        announcement_expires_at: null,
      },
      "Announcement banner cleared",
    );
  }

  async function handleRevokeAllSessions(reasonOverride?: string) {
    const reason = (reasonOverride ?? revokeReasonDraft).trim();
    if (reason.length < 3) {
      setControlError("Enter a session revocation reason (at least 3 characters).");
      return;
    }

    setSavingControl("revoke_all_sessions");
    setControlError(null);
    try {
      const res = await fetch("/api/operator/sessions/revoke-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        revoked_count?: number;
        error?: string;
        code?: string;
      } | null;

      if (res.status === 403 && data?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator%2Fcontrols");
        return;
      }
      if (res.status === 403 && data?.code === "STEP_UP_REQUIRED") {
        setPendingStepUpAction({ kind: "revoke_all_sessions", reason });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Unable to revoke user sessions.");
      }

      setRevokeModalOpen(false);
      setRevokeReasonDraft("");
      toast.success(
        "Non-operator sessions revoked",
        `Disconnected ${data.revoked_count ?? 0} non-operator session(s); verified operators stayed signed in.`,
      );
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : "Failed to revoke sessions.",
      );
    } finally {
      setSavingControl(null);
    }
  }

  async function handleResumeNormalOperations() {
    const ok = await patchSettings(
      "resume_normal",
      {
        maintenance_mode: false,
        signups_paused: false,
        guest_uploads_paused: false,
        workspace_writes_paused: false,
        api_keys_paused: false,
        non_critical_emails_paused: false,
        pow_strict_mode: false,
      },
      "Normal operations resumed",
    );
    if (!ok) {
      setPendingStepUpAction({ kind: "resume_normal" });
    } else {
      setResumeModalOpen(false);
    }
  }

  const activeGateCount = [
    settings.signupsPaused,
    settings.guestUploadsPaused,
    settings.workspaceWritesPaused,
    settings.apiKeysPaused,
    settings.nonCriticalEmailsPaused,
    settings.powStrictMode,
  ].filter(Boolean).length;
  const anyRestrictionActive =
    maintenanceState !== "off" || activeGateCount > 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <SectionHeader
          as="h1"
          eyebrow="Gateward Sentinel"
          title="Site Controls & Maintenance"
          description="Schedule planned maintenance, enforce public or workspace traffic gates, publish scoped announcements, and execute emergency session actions."
        />
        <div className="flex flex-wrap items-center gap-2">
          {settings.updatedAt && (
            <Badge variant="neutral">
              Updated {formatShortTimestamp(settings.updatedAt)}
            </Badge>
          )}
          <Link
            href="/operator/sandbox"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/40"
          >
            <span>Test in Sandbox</span>
          </Link>
          <Link
            href="/status"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/40"
          >
            <span>Public /status</span>
            <ExternalLinkIcon className="h-3 w-3 text-muted" />
          </Link>
        </div>
      </div>

      {controlError && (
        <AlertBanner variant="danger" title="Settings update failed">
          <p>{controlError}</p>
        </AlertBanner>
      )}

      {billingMode && (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Billing &amp; launch mode</CardTitle>
              <CardDescription>
                Live environment status for subscriptions, Free Open Beta, and
                Stripe configuration.
              </CardDescription>
            </div>
            <Badge
              variant={
                billingMode.openBetaEnabled
                  ? "info"
                  : billingMode.stripeConfigured
                    ? "success"
                    : "warning"
              }
            >
              {billingMode.openBetaEnabled
                ? "Free Open Beta active"
                : billingMode.devSimulatorEnabled
                  ? "Dev Billing Simulator"
                  : billingMode.stripeConfigured
                    ? "Live Stripe Billing"
                    : "Billing Unconfigured"}
            </Badge>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-xs text-fg-secondary sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                <code className="font-mono text-fg">
                  BILLING_OPEN_BETA_MODE
                </code>
                :{" "}
                <strong className="text-fg">
                  {billingMode.explicitBetaEnvFlag ? "true" : "off"}
                </strong>
              </span>
              <span>
                Stripe keys:{" "}
                <strong className="text-fg">
                  {billingMode.stripeConfigured ? "Configured" : "Not set"}
                </strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/operator/codes"
                className="inline-flex items-center rounded-lg border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/40"
              >
                Partner Access Codes
              </Link>
              <Link
                href="/operator/users"
                className="inline-flex items-center rounded-lg border border-border bg-canvas px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/40"
              >
                Users &amp; Overrides
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Card 0.5: Pricing, Beta & Site Features */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Pricing, beta &amp; site features</CardTitle>
            <CardDescription>
              Control paid plan price visibility, the Monthly / Yearly toggle,
              beta feedback collection, partner access codes, and early access
              request forms across the live site without redeploying.
            </CardDescription>
          </div>
          <Badge variant={settings.showPublicPricing ? "success" : "neutral"}>
            {settings.showPublicPricing
              ? settings.showBillingIntervalToggle
                ? "Prices & interval toggle visible"
                : "Prices visible · toggle hidden"
              : "Paid prices hidden (Coming soon)"}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border rounded-b-xl border-t border-border bg-elevated/30">
            <div className="p-4">
              <Switch
                id="toggle-show-public-pricing"
                checked={settings.showPublicPricing}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "show_public_pricing",
                    { show_public_pricing: next },
                    next
                      ? "Paid plan prices are now visible"
                      : "Paid plan prices hidden (Coming soon)",
                  )
                }
                label="Show paid plan prices publicly"
                description="When off, Pro and Team cards stay visible with all features on /pricing, /app/billing, and /app/team but hide dollar pricing."
              />
            </div>
            <div className="p-4">
              <Switch
                id="toggle-show-billing-interval"
                checked={settings.showBillingIntervalToggle}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "show_billing_interval_toggle",
                    { show_billing_interval_toggle: next },
                    next
                      ? "Monthly / Yearly toggle enabled"
                      : "Monthly / Yearly toggle hidden",
                  )
                }
                label="Show Monthly / Yearly billing toggle"
                description="Hides or reveals the billing interval switcher without removing annual pricing logic. Displays only when paid plan prices are visible."
              />
            </div>
            <div className="p-4">
              <Switch
                id="toggle-beta-feedback-enabled"
                checked={settings.betaFeedbackEnabled}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "beta_feedback_enabled",
                    { beta_feedback_enabled: next },
                    next
                      ? "Beta feedback forms enabled"
                      : "Beta feedback forms paused",
                  )
                }
                label="Allow beta feedback submissions"
                description="Controls the /feedback page, workspace feedback card, footer modal trigger, and POST /api/feedback (except early access requests)."
              />
            </div>
            <div className="p-4">
              <Switch
                id="toggle-access-codes-enabled"
                checked={settings.accessCodesEnabled}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "access_codes_enabled",
                    { access_codes_enabled: next },
                    next
                      ? "Partner access code redemption enabled"
                      : "Partner access code redemption paused",
                  )
                }
                label="Allow partner / trial access code redemption"
                description="Shows or hides the access code box on /app/billing and enforces POST /api/billing/redeem-code."
              />
            </div>
            <div className="p-4">
              <Switch
                id="toggle-early-access-requests-enabled"
                checked={settings.earlyAccessRequestsEnabled}
                disabled={savingControl !== null}
                onCheckedChange={(next) =>
                  void patchSettings(
                    "early_access_requests_enabled",
                    { early_access_requests_enabled: next },
                    next
                      ? "Early access request forms enabled"
                      : "Early access request forms closed",
                  )
                }
                label="Allow Pro / Team early access requests"
                description="Controls the inline early access request form on /contact and Request Early Access CTAs on /pricing and /app/billing."
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Card 1: Maintenance & Availability */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Maintenance &amp; availability</CardTitle>
            <CardDescription>
              Control full lockouts, read-only drain mode (allowing existing links to be viewed/decrypted), or workspace-only pauses with optional scheduled ETA.
            </CardDescription>
          </div>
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
            {maintenanceState === "off"
              ? "Normal operation"
              : `${maintenanceState} (${formatScopeLabel(settings.maintenanceScope)})`}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="rounded-xl border border-border bg-elevated/30 p-4">
            <Switch
              id="toggle-maintenance-mode"
              checked={settings.maintenanceMode}
              disabled={savingControl !== null}
              onCheckedChange={handleMaintenanceToggle}
              label="Maintenance mode (scheduled or immediate gate)"
              description="Engage full 503 lockout, read-only drain mode, or workspace-only maintenance while keeping verified operator sessions unlocked."
            />

            {maintenanceState === "scheduled" && (
              <AlertBanner
                variant="neutral"
                title="Planned maintenance scheduled"
                className="mt-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p>
                    Scope: <span className="font-medium">{formatScopeLabel(settings.maintenanceScope)}</span>
                    {settings.maintenanceStartsAt && (
                      <>
                        {" "}· Starts{" "}
                        <span className="font-mono">
                          {formatShortTimestamp(settings.maintenanceStartsAt)}
                        </span>
                      </>
                    )}
                    {settings.maintenanceEndsAt && (
                      <>
                        {" "}· ETA{" "}
                        <span className="font-mono">
                          {formatShortTimestamp(settings.maintenanceEndsAt)}
                        </span>
                      </>
                    )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={savingControl === "maintenance_mode"}
                    disabled={savingControl !== null}
                    onClick={() => void handleMaintenanceToggle(false)}
                  >
                    Cancel Schedule
                  </Button>
                </div>
              </AlertBanner>
            )}

            {maintenanceState === "countdown" && (
              <AlertBanner
                variant="warning"
                title={`Countdown active: ${formatCountdown(remainingCountdownSeconds)}`}
                className="mt-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p>
                    Active users see a live warning bar before{" "}
                    <span className="font-medium">
                      {formatScopeLabel(settings.maintenanceScope)}
                    </span>{" "}
                    engages. Verified operator sessions remain exempt.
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
                title={
                  settings.maintenanceScope === "read_only"
                    ? "Read-only maintenance active"
                    : settings.maintenanceScope === "workspace_only"
                      ? "Workspace-only maintenance active (503)"
                      : "Maintenance lockout active (503)"
                }
                className="mt-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p>
                    {settings.maintenanceScope === "read_only"
                      ? "Viewing and decrypting existing links remain open; new mutations return HTTP 503."
                      : settings.maintenanceScope === "workspace_only"
                        ? "/app/* and workspace APIs return HTTP 503; public pages and recipient links stay online."
                        : "Non-operator traffic is receiving HTTP 503 Maintenance Mode. Your verified operator session remains active."}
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
          </div>

          {/* Scope selector & custom message presets */}
          <div className="grid gap-4 rounded-xl border border-border bg-elevated/30 p-4 lg:grid-cols-3">
            <div className="space-y-2">
              <Select
                id="maintenance-scope-select"
                label="Maintenance scope"
                value={scopeDraft}
                onChange={(e) => setScopeDraft(e.target.value as MaintenanceScope)}
              >
                <option value="full">Full site lockout (503 everywhere)</option>
                <option value="read_only">
                  Read-only drain (downloads stay open)
                </option>
                <option value="workspace_only">
                  Workspace only (/app locked, links open)
                </option>
              </Select>
              {settings.maintenanceMode && scopeDraft !== settings.maintenanceScope && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={savingControl === "maintenance_scope"}
                  disabled={savingControl !== null}
                  onClick={() =>
                    void patchSettings(
                      "maintenance_scope",
                      { maintenance_scope: scopeDraft },
                      "Maintenance scope updated",
                    )
                  }
                >
                  Apply scope change
                </Button>
              )}
            </div>

            <form
              onSubmit={handleSaveMaintenanceMessage}
              className="space-y-2 lg:col-span-2"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input
                    id="maintenance-message-input"
                    label="Custom maintenance message"
                    value={maintenanceMessageDraft}
                    onChange={(e) => setMaintenanceMessageDraft(e.target.value)}
                    maxLength={500}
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
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted">Presets:</span>
                {MESSAGE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setMaintenanceMessageDraft(preset.text)}
                    className="cursor-pointer rounded-md border border-border bg-surface px-2 py-0.5 text-xs text-fg-secondary hover:border-accent/40 hover:text-fg"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </form>
          </div>

          {/* Progressive Disclosure: Calendar Schedule & Auto-End */}
          <details className="rounded-xl border border-border bg-elevated/20 p-4">
            <summary className="cursor-pointer text-sm font-medium text-fg">
              Schedule future maintenance window &amp; auto-end
            </summary>
            <form
              onSubmit={handleScheduleWindowSubmit}
              className="mt-4 space-y-4 border-t border-border pt-4"
            >
              <div className="grid gap-4 sm:grid-cols-3">
                <Input
                  id="maintenance-schedule-start"
                  type="datetime-local"
                  label="Window start (local time)"
                  value={scheduleStartDraft}
                  onChange={(e) => setScheduleStartDraft(e.target.value)}
                  required
                />
                <Input
                  id="maintenance-schedule-end"
                  type="datetime-local"
                  label="Estimated completion / ETA (optional)"
                  value={scheduleEndDraft}
                  onChange={(e) => setScheduleEndDraft(e.target.value)}
                />
                <Input
                  id="maintenance-warning-seconds"
                  type="number"
                  min={0}
                  max={3600}
                  label="Warning countdown before start (sec)"
                  value={warningSecondsDraft}
                  onChange={(e) => setWarningSecondsDraft(e.target.value)}
                />
              </div>
              <Checkbox
                id="maintenance-auto-end"
                checked={scheduleAutoEndDraft}
                onChange={(e) => setScheduleAutoEndDraft(e.target.checked)}
                label="Automatically lift maintenance when ETA is reached"
                description="Requires an estimated completion timestamp above."
              />
              <Button
                type="submit"
                size="sm"
                loading={savingControl === "maintenance_schedule"}
                disabled={savingControl !== null}
              >
                Schedule maintenance window
              </Button>
            </form>
          </details>
        </CardContent>
      </Card>

      {/* Card 2: Public Site & Workspace Traffic Gates */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Public site &amp; workspace traffic gates</CardTitle>
            <CardDescription>
              Targeted circuit-breakers propagate across web, API, and background workers within seconds without taking the rest of Gateward offline.
            </CardDescription>
          </div>
          <Badge variant={activeGateCount > 0 ? "warning" : "success"}>
            {activeGateCount > 0
              ? `${activeGateCount} gate(s) paused/strict`
              : "All gates normal"}
          </Badge>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-1">
            <p className="mb-2 text-xs font-semibold text-muted">
              Public site controls
            </p>
            <div className="divide-y divide-border rounded-xl border border-border bg-elevated/30">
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
                  description="Return HTTP 503 on public /api/auth/signup* endpoints while keeping existing sign-ins open."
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
                  label="Pause anonymous &amp; guest uploads"
                  description="Block new public File Request submissions and Client Room guest uploads while keeping signed-in senders operational."
                />
              </div>
              <div className="p-4">
                <Switch
                  id="toggle-pow-strict-mode"
                  checked={settings.powStrictMode}
                  disabled={savingControl !== null}
                  onCheckedChange={(next) =>
                    void patchSettings(
                      "pow_strict_mode",
                      { pow_strict_mode: next },
                      next
                        ? "Strict PoW under-attack mode enabled"
                        : "Strict PoW mode disabled",
                    )
                  }
                  label="Strict PoW / Under-attack mode (+4 bits)"
                  description="Raises Web Crypto Proof-of-Work difficulty on public abuse, signup, reset, and guest endpoints for non-operators."
                />
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <p className="mb-2 text-xs font-semibold text-muted">
              Workspace, API &amp; outbound controls
            </p>
            <div className="divide-y divide-border rounded-xl border border-border bg-elevated/30">
              <div className="p-4">
                <Switch
                  id="toggle-pause-workspace-writes"
                  checked={settings.workspaceWritesPaused}
                  disabled={savingControl !== null}
                  onCheckedChange={(next) =>
                    void patchSettings(
                      "workspace_writes_paused",
                      { workspace_writes_paused: next },
                      next
                        ? "New workspace writes paused"
                        : "Workspace writes resumed",
                    )
                  }
                  label="Pause new workspace transfers, dropboxes &amp; rooms"
                  description="Return HTTP 503 on authenticated creation endpoints while keeping downloads, decrypts, and burns available."
                />
              </div>
              <div className="p-4">
                <Switch
                  id="toggle-pause-api-keys"
                  checked={settings.apiKeysPaused}
                  disabled={savingControl !== null}
                  onCheckedChange={(next) =>
                    void patchSettings(
                      "api_keys_paused",
                      { api_keys_paused: next },
                      next
                        ? "API key traffic paused"
                        : "API key traffic resumed",
                    )
                  }
                  label="Pause Bearer API key (gw_live_*) traffic"
                  description="Immediately return HTTP 503 for CLI and programmatic API keys while keeping browser sessions unaffected."
                />
              </div>
              <div className="p-4">
                <Switch
                  id="toggle-pause-non-critical-emails"
                  checked={settings.nonCriticalEmailsPaused}
                  disabled={savingControl !== null}
                  onCheckedChange={(next) =>
                    void patchSettings(
                      "non_critical_emails_paused",
                      { non_critical_emails_paused: next },
                      next
                        ? "Non-critical notifications & webhooks paused"
                        : "Notifications & webhooks resumed",
                    )
                  }
                  label="Pause non-critical emails &amp; outbound webhooks"
                  description="Defers activity alerts, reminders, and webhook deliveries while keeping signup OTP, password reset, and split-key OTP flowing."
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Card 3: Scoped & Expiring Announcements */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Announcements &amp; status notices</CardTitle>
            <CardDescription>
              Publish a banner across all pages, only the public site, only the signed-in workspace, or only /status with an optional safe CTA link and expiry.
            </CardDescription>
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
              Active: {settings.announcementLevel} ({settings.announcementAudience})
            </Badge>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSaveAnnouncement} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <Textarea
                  id="announcement-banner-input"
                  label="Banner text"
                  rows={2}
                  maxLength={500}
                  value={announcementDraft}
                  onChange={(e) => setAnnouncementDraft(e.target.value)}
                  placeholder="Optional banner notice for visitors or workspace users (max 500 chars)..."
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
              <Select
                id="announcement-audience-select"
                label="Audience scope"
                value={announcementAudienceDraft}
                onChange={(e) =>
                  setAnnouncementAudienceDraft(
                    e.target.value as AnnouncementAudience,
                  )
                }
              >
                <option value="all">All surfaces (public + app + status)</option>
                <option value="public">Public site only</option>
                <option value="workspace">Workspace (/app) only</option>
                <option value="status_only">System /status page only</option>
              </Select>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                id="announcement-cta-label"
                label="Optional CTA label"
                maxLength={60}
                value={ctaLabelDraft}
                onChange={(e) => setCtaLabelDraft(e.target.value)}
                placeholder="View status updates"
              />
              <Input
                id="announcement-cta-href"
                label="Optional CTA link (/path or https://)"
                maxLength={500}
                value={ctaHrefDraft}
                onChange={(e) => setCtaHrefDraft(e.target.value)}
                placeholder="/status"
              />
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    id="announcement-expires-at"
                    type="datetime-local"
                    label="Auto-expire at (optional)"
                    value={announcementExpiresDraft}
                    onChange={(e) =>
                      setAnnouncementExpiresDraft(e.target.value)
                    }
                  />
                </div>
                {announcementExpiresDraft && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setAnnouncementExpiresDraft("")}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>

            {announcementDraft.trim() && (
              <div className="overflow-hidden rounded-xl border border-border">
                <AnnouncementBanner
                  message={announcementDraft}
                  level={announcementLevelDraft}
                  ctaLabel={ctaLabelDraft}
                  ctaHref={ctaHrefDraft}
                  dismissible={false}
                />
              </div>
            )}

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

      {/* Card 4: Emergency Operations */}
      <Card>
        <CardHeader>
          <CardTitle>Emergency actions</CardTitle>
          <CardDescription>
            Step-up-protected incident actions recorded directly onto the operator governance hash chain.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-elevated/30 p-4">
            <div>
              <p className="text-sm font-medium text-fg">
                Sign out all non-operator sessions
              </p>
              <p className="mt-1 text-xs text-muted">
                Immediately invalidates every standard user session across the platform while keeping verified operator sessions signed in.
              </p>
            </div>
            <div>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={savingControl !== null}
                onClick={() => setRevokeModalOpen(true)}
              >
                Revoke All User Sessions
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-elevated/30 p-4">
            <div>
              <p className="text-sm font-medium text-fg">
                Resume normal operations
              </p>
              <p className="mt-1 text-xs text-muted">
                Atomically disables maintenance mode and clears all six traffic pauses/strict PoW flags in one audited operation.
              </p>
            </div>
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingControl !== null || !anyRestrictionActive}
                onClick={() => setResumeModalOpen(true)}
              >
                Resume Normal Operations
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Maintenance Confirmation Modal */}
      <Modal
        isOpen={confirmMaintenanceOpen}
        onClose={() => {
          if (savingControl === null) setConfirmMaintenanceOpen(false);
        }}
        title="Enable maintenance mode?"
        description="Engages the selected maintenance scope for public pages or APIs while keeping verified operator sessions and auth recovery accessible."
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
          <Select
            id="modal-maintenance-scope"
            label="Maintenance scope"
            value={modalScopeDraft}
            onChange={(e) =>
              setModalScopeDraft(e.target.value as MaintenanceScope)
            }
          >
            <option value="full">Full site lockout (503 everywhere)</option>
            <option value="read_only">
              Read-only drain (existing downloads stay open)
            </option>
            <option value="workspace_only">
              Workspace only (/app locked, recipient links open)
            </option>
          </Select>

          <Input
            id="maintenance-countdown-seconds"
            type="number"
            min={0}
            max={300}
            label="Countdown before 503 lockout (seconds)"
            hint="Default is 30 seconds to warn active users before engagement. Set 0 for immediate engagement (max 300 seconds)."
            value={countdownSecondsDraft}
            onChange={(e) => setCountdownSecondsDraft(e.target.value)}
          />

          <Select
            id="maintenance-eta-minutes"
            label="Estimated duration / ETA (optional)"
            value={modalEtaMinutesDraft}
            onChange={(e) => setModalEtaMinutesDraft(e.target.value)}
          >
            <option value="">No fixed ETA</option>
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="120">2 hours</option>
          </Select>

          {modalEtaMinutesDraft && (
            <Checkbox
              id="modal-maintenance-auto-end"
              checked={modalAutoEndDraft}
              onChange={(e) => setModalAutoEndDraft(e.target.checked)}
              label="Automatically end maintenance when ETA expires"
            />
          )}

          <Checkbox
            id="maintenance-revoke-sessions"
            checked={revokeSessionsDraft}
            onChange={(e) => setRevokeSessionsDraft(e.target.checked)}
            label="Revoke non-operator sessions when lockout engages"
            description="Automatically signs out all non-operator users once the countdown completes. Verified operator sessions remain unaffected."
          />
        </div>
      </Modal>

      {/* Global Session Revocation Confirmation Modal */}
      <Modal
        isOpen={revokeModalOpen}
        onClose={() => {
          if (savingControl === null) setRevokeModalOpen(false);
        }}
        title="Revoke all non-operator sessions?"
        description="Every signed-in user (excluding verified operator sessions) will be signed out immediately and prompted to log back in."
        preventClose={savingControl !== null}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingControl !== null}
              onClick={() => setRevokeModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={savingControl === "revoke_all_sessions"}
              onClick={() => void handleRevokeAllSessions()}
            >
              Confirm Revoke All Sessions
            </Button>
          </div>
        }
      >
        <Input
          id="revoke-all-sessions-reason"
          label="Audit reason (required)"
          minLength={3}
          maxLength={300}
          value={revokeReasonDraft}
          onChange={(e) => setRevokeReasonDraft(e.target.value)}
          placeholder="Incident response: suspected session compromise..."
        />
      </Modal>

      {/* Resume Normal Operations Modal */}
      <Modal
        isOpen={resumeModalOpen}
        onClose={() => {
          if (savingControl === null) setResumeModalOpen(false);
        }}
        title="Resume normal site operations?"
        description="Disables maintenance mode and clears all traffic pauses (signups, guest uploads, workspace writes, API keys, non-critical emails, and strict PoW)."
        preventClose={savingControl !== null}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingControl !== null}
              onClick={() => setResumeModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              loading={savingControl === "resume_normal"}
              onClick={() => void handleResumeNormalOperations()}
            >
              Resume Normal Operations
            </Button>
          </div>
        }
      >
        <p className="text-sm text-fg-secondary">
          Public visitors, workspace senders, and API keys will immediately regain full access.
        </p>
      </Modal>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingStepUpAction(null);
        }}
        actionDescription="Confirm your operator identity before applying this site-wide safety control."
        onVerified={async () => {
          const pending = pendingStepUpAction;
          setStepUpOpen(false);
          setPendingStepUpAction(null);
          if (!pending) return;
          if (pending.kind === "patch") {
            await patchSettings(
              pending.key,
              pending.payload,
              pending.successTitle,
              { skipStepUpCheck: true },
            );
          } else if (pending.kind === "confirm_enable_maintenance") {
            await handleConfirmEnableMaintenance({ skipStepUpCheck: true });
          } else if (pending.kind === "revoke_all_sessions") {
            await handleRevokeAllSessions(pending.reason);
          } else if (pending.kind === "resume_normal") {
            await handleResumeNormalOperations();
          }
        }}
      />
    </div>
  );
}
