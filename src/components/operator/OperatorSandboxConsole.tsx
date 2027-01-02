"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { OperatorStepUpModal } from "@/components/operator/OperatorStepUpModal";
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
import type { PlanTier } from "@/lib/entitlements/plans";
import { formatShortTimestamp } from "@/lib/operator/format";
import type { MaintenanceScope } from "@/lib/operator/maintenance";
import type { OperatorSandboxState } from "@/lib/operator/sandbox";
import type {
  AnnouncementAudience,
  AnnouncementLevel,
  SystemSettings,
} from "@/lib/operator/settings";

interface OperatorSandboxConsoleProps {
  initialSandbox: OperatorSandboxState | null;
  initialLiveSettings: SystemSettings;
}

export function OperatorSandboxConsole({
  initialSandbox,
  initialLiveSettings,
}: OperatorSandboxConsoleProps) {
  const router = useRouter();
  const toast = useToast();

  const [sandbox, setSandbox] = useState<OperatorSandboxState | null>(
    initialSandbox,
  );
  const [liveSettings, setLiveSettings] =
    useState<SystemSettings>(initialLiveSettings);

  const [previewPlanTier, setPreviewPlanTier] = useState<"" | PlanTier>(
    initialSandbox?.preview_plan_tier ?? "",
  );
  const [announcementBanner, setAnnouncementBanner] = useState(
    initialSandbox?.draft_settings.announcement_banner ??
      initialLiveSettings.announcementBanner ??
      "",
  );
  const [announcementLevel, setAnnouncementLevel] = useState<AnnouncementLevel>(
    initialSandbox?.draft_settings.announcement_level ??
      initialLiveSettings.announcementLevel,
  );
  const [announcementAudience, setAnnouncementAudience] =
    useState<AnnouncementAudience>(
      initialSandbox?.draft_settings.announcement_audience ??
        initialLiveSettings.announcementAudience,
    );
  const [announcementCtaLabel, setAnnouncementCtaLabel] = useState(
    initialSandbox?.draft_settings.announcement_cta_label ??
      initialLiveSettings.announcementCtaLabel ??
      "",
  );
  const [announcementCtaHref, setAnnouncementCtaHref] = useState(
    initialSandbox?.draft_settings.announcement_cta_href ??
      initialLiveSettings.announcementCtaHref ??
      "",
  );
  const [signupsPaused, setSignupsPaused] = useState<boolean>(
    initialSandbox?.draft_settings.signups_paused ??
      initialLiveSettings.signupsPaused,
  );
  const [guestUploadsPaused, setGuestUploadsPaused] = useState<boolean>(
    initialSandbox?.draft_settings.guest_uploads_paused ??
      initialLiveSettings.guestUploadsPaused,
  );
  const [workspaceWritesPaused, setWorkspaceWritesPaused] = useState<boolean>(
    initialSandbox?.draft_settings.workspace_writes_paused ??
      initialLiveSettings.workspaceWritesPaused,
  );
  const [apiKeysPaused, setApiKeysPaused] = useState<boolean>(
    initialSandbox?.draft_settings.api_keys_paused ??
      initialLiveSettings.apiKeysPaused,
  );
  const [nonCriticalEmailsPaused, setNonCriticalEmailsPaused] =
    useState<boolean>(
      initialSandbox?.draft_settings.non_critical_emails_paused ??
        initialLiveSettings.nonCriticalEmailsPaused,
    );
  const [powStrictMode, setPowStrictMode] = useState<boolean>(
    initialSandbox?.draft_settings.pow_strict_mode ??
      initialLiveSettings.powStrictMode,
  );
  const [showPublicPricing, setShowPublicPricing] = useState<boolean>(
    initialSandbox?.draft_settings.show_public_pricing ??
      initialLiveSettings.showPublicPricing,
  );
  const [showBillingIntervalToggle, setShowBillingIntervalToggle] =
    useState<boolean>(
      initialSandbox?.draft_settings.show_billing_interval_toggle ??
        initialLiveSettings.showBillingIntervalToggle,
    );
  const [betaFeedbackEnabled, setBetaFeedbackEnabled] = useState<boolean>(
    initialSandbox?.draft_settings.beta_feedback_enabled ??
      initialLiveSettings.betaFeedbackEnabled,
  );
  const [accessCodesEnabled, setAccessCodesEnabled] = useState<boolean>(
    initialSandbox?.draft_settings.access_codes_enabled ??
      initialLiveSettings.accessCodesEnabled,
  );
  const [earlyAccessRequestsEnabled, setEarlyAccessRequestsEnabled] =
    useState<boolean>(
      initialSandbox?.draft_settings.early_access_requests_enabled ??
        initialLiveSettings.earlyAccessRequestsEnabled,
    );
  const [maintenanceMode, setMaintenanceMode] = useState<boolean>(
    initialSandbox?.draft_settings.maintenance_mode ?? false,
  );
  const [maintenanceScope, setMaintenanceScope] = useState<MaintenanceScope>(
    initialSandbox?.draft_settings.maintenance_scope ??
      initialLiveSettings.maintenanceScope,
  );
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    initialSandbox?.draft_settings.maintenance_message ??
      initialLiveSettings.maintenanceMessage ??
      "",
  );
  const [countdownSeconds, setCountdownSeconds] = useState<string>(
    String(
      initialSandbox?.draft_settings.maintenance_countdown_seconds ?? 30,
    ),
  );

  const [busy, setBusy] = useState<"save" | "publish" | "exit" | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishRevokeSessions, setPublishRevokeSessions] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);

  async function handleSaveSandbox(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setErrorBanner(null);
    try {
      const trimmedBanner = announcementBanner.trim();
      const trimmedMaintMsg = maintenanceMessage.trim();
      const trimmedCtaLabel = announcementCtaLabel.trim();
      const trimmedCtaHref = announcementCtaHref.trim();
      const parsedCountdown = Math.min(
        300,
        Math.max(0, Number.parseInt(countdownSeconds || "30", 10) || 0),
      );

      const res = await fetch("/api/operator/sandbox", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preview_plan_tier: previewPlanTier === "" ? null : previewPlanTier,
          announcement_banner: trimmedBanner.length > 0 ? trimmedBanner : null,
          announcement_level: announcementLevel,
          announcement_audience: announcementAudience,
          announcement_cta_label:
            trimmedCtaLabel.length > 0 ? trimmedCtaLabel : null,
          announcement_cta_href:
            trimmedCtaHref.length > 0 ? trimmedCtaHref : null,
          signups_paused: signupsPaused,
          guest_uploads_paused: guestUploadsPaused,
          workspace_writes_paused: workspaceWritesPaused,
          api_keys_paused: apiKeysPaused,
          non_critical_emails_paused: nonCriticalEmailsPaused,
          pow_strict_mode: powStrictMode,
          show_public_pricing: showPublicPricing,
          show_billing_interval_toggle: showBillingIntervalToggle,
          beta_feedback_enabled: betaFeedbackEnabled,
          access_codes_enabled: accessCodesEnabled,
          early_access_requests_enabled: earlyAccessRequestsEnabled,
          maintenance_mode: maintenanceMode,
          maintenance_scope: maintenanceScope,
          maintenance_message:
            trimmedMaintMsg.length > 0 ? trimmedMaintMsg : null,
          maintenance_countdown_seconds: parsedCountdown,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        sandbox?: OperatorSandboxState;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator%2Fsandbox");
        return;
      }
      if (!res.ok || !payload?.ok || !payload.sandbox) {
        throw new Error(payload?.error ?? "Unable to save sandbox draft.");
      }

      setSandbox(payload.sandbox);
      toast.success(
        "Sandbox preview active",
        "Draft overrides now apply only to your current operator browser session.",
      );
      router.refresh();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to save sandbox draft.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleExitSandbox() {
    setBusy("exit");
    setErrorBanner(null);
    try {
      const res = await fetch("/api/operator/sandbox", { method: "DELETE" });
      if (!res.ok) {
        throw new Error("Unable to exit sandbox.");
      }
      setSandbox(null);
      toast.success("Sandbox discarded", "Your session returned to live state.");
      router.refresh();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Unable to exit sandbox.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmPublish() {
    setBusy("publish");
    setErrorBanner(null);
    try {
      const parsedCountdown = Math.min(
        300,
        Math.max(0, Number.parseInt(countdownSeconds || "30", 10) || 0),
      );
      const res = await fetch("/api/operator/sandbox/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countdown_seconds: parsedCountdown,
          maintenance_revoke_sessions: publishRevokeSessions,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        settings?: SystemSettings;
        code?: string;
        error?: string;
      } | null;

      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setStepUpOpen(true);
        return;
      }
      if (res.status === 403 && payload?.code === "OPERATOR_UNLOCK_REQUIRED") {
        router.push("/operator/unlock?next=%2Foperator%2Fsandbox");
        return;
      }
      if (!res.ok || !payload?.ok || !payload.settings) {
        throw new Error(payload?.error ?? "Unable to publish sandbox draft.");
      }

      setLiveSettings(payload.settings);
      setSandbox(null);
      setPublishModalOpen(false);
      toast.success(
        "Published to live system settings",
        "Site-wide overrides applied cleanly.",
      );
      router.refresh();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to publish sandbox.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <SectionHeader
          as="h1"
          eyebrow="Gateward Sentinel"
          title="Private Sandbox Preview Mode"
          description="Safely test banners, signup/guest-upload pauses, plan tier UI, and the 30s Maintenance Mode countdown/503 screen strictly inside your own operator browser session before publishing live."
        />
        {sandbox ? (
          <Badge variant="warning">
            SANDBOX PREVIEW — Expires {formatShortTimestamp(sandbox.expires_at)}
          </Badge>
        ) : (
          <Badge variant="neutral">Sandbox inactive</Badge>
        )}
      </div>

      {sandbox && (
        <AlertBanner
          variant="warning"
          title="SANDBOX PREVIEW — Only visible to you"
        >
          <p>
            Other users and visitors continue seeing live production settings.
            Preview changes below, jump to any page to inspect them live in your
            session, or publish them when ready.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(["/", "/app", "/pricing", "/signup"] as const).map((href) => (
              <Link
                key={href}
                href={href}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-fg hover:border-accent/40"
              >
                <span>Open {href}</span>
                <ExternalLinkIcon className="h-3 w-3 text-muted" />
              </Link>
            ))}
          </div>
        </AlertBanner>
      )}

      {errorBanner && (
        <AlertBanner variant="danger" title="Sandbox error">
          <p>{errorBanner}</p>
        </AlertBanner>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Draft overrides</CardTitle>
            <CardDescription>
              Configure draft settings scoped exclusively to your current
              session.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveSandbox} className="space-y-5">
              <Select
                id="sandbox-plan-tier"
                label="Preview plan tier (local session only — never published)"
                hint="Inspect Free, Pro, or Team limits and badges in /app and /app/send without altering your user row."
                value={previewPlanTier}
                onChange={(e) =>
                  setPreviewPlanTier(e.target.value as "" | PlanTier)
                }
              >
                <option value="">Use my real plan tier</option>
                <option value="free">Preview Free tier</option>
                <option value="pro">Preview Pro tier</option>
                <option value="team">Preview Team tier</option>
              </Select>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Textarea
                    id="sandbox-announcement-banner"
                    label="Draft announcement banner"
                    rows={2}
                    maxLength={280}
                    value={announcementBanner}
                    onChange={(e) => setAnnouncementBanner(e.target.value)}
                    placeholder="Optional draft announcement banner..."
                  />
                </div>
                <Select
                  id="sandbox-announcement-level"
                  label="Banner severity"
                  value={announcementLevel}
                  onChange={(e) =>
                    setAnnouncementLevel(e.target.value as AnnouncementLevel)
                  }
                >
                  <option value="info">Info (indigo)</option>
                  <option value="warning">Warning (amber)</option>
                  <option value="critical">Critical (crimson)</option>
                </Select>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Select
                  id="sandbox-announcement-audience"
                  label="Banner audience"
                  value={announcementAudience}
                  onChange={(e) =>
                    setAnnouncementAudience(
                      e.target.value as AnnouncementAudience,
                    )
                  }
                >
                  <option value="all">All surfaces</option>
                  <option value="public">Public site only</option>
                  <option value="workspace">Workspace (/app) only</option>
                  <option value="status_only">/status page only</option>
                </Select>
                <Input
                  id="sandbox-announcement-cta-label"
                  label="Optional CTA label"
                  maxLength={60}
                  value={announcementCtaLabel}
                  onChange={(e) => setAnnouncementCtaLabel(e.target.value)}
                  placeholder="View details"
                />
                <Input
                  id="sandbox-announcement-cta-href"
                  label="Optional CTA link"
                  maxLength={500}
                  value={announcementCtaHref}
                  onChange={(e) => setAnnouncementCtaHref(e.target.value)}
                  placeholder="/status or https://..."
                />
              </div>

              <div className="divide-y divide-border rounded-xl border border-border bg-elevated/30">
                <div className="p-4">
                  <Switch
                    id="sandbox-signups-paused"
                    checked={signupsPaused}
                    disabled={busy !== null}
                    onCheckedChange={setSignupsPaused}
                    label="Preview signups paused (503 on POST /api/auth/signup)"
                    description="Applies only to your session when testing signup flows."
                  />
                </div>
                <div className="p-4">
                  <Switch
                    id="sandbox-guest-uploads-paused"
                    checked={guestUploadsPaused}
                    disabled={busy !== null}
                    onCheckedChange={setGuestUploadsPaused}
                    label="Preview guest uploads paused (503 on File Request & guest Client Room uploads)"
                    description="Applies only to your session."
                  />
                </div>
                <div className="space-y-3 p-4">
                  <Switch
                    id="sandbox-maintenance-mode"
                    checked={maintenanceMode}
                    disabled={busy !== null}
                    onCheckedChange={setMaintenanceMode}
                    label="Preview Maintenance Mode countdown & 503 lockout screen"
                    description="Starts a private countdown in your non-admin tabs and transitions to the sandbox 503 screen with an Exit Sandbox button."
                  />
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <Input
                        id="sandbox-maintenance-message"
                        label="Draft maintenance message"
                        maxLength={280}
                        value={maintenanceMessage}
                        onChange={(e) => setMaintenanceMessage(e.target.value)}
                        placeholder="Scheduled database upgrade in progress..."
                      />
                    </div>
                    <Select
                      id="sandbox-maintenance-scope"
                      label="Scope"
                      value={maintenanceScope}
                      onChange={(e) =>
                        setMaintenanceScope(e.target.value as MaintenanceScope)
                      }
                    >
                      <option value="full">Full lockout</option>
                      <option value="read_only">Read-only drain</option>
                      <option value="workspace_only">Workspace only</option>
                    </Select>
                    <Input
                      id="sandbox-maintenance-countdown"
                      type="number"
                      min={0}
                      max={300}
                      label="Countdown (sec)"
                      value={countdownSeconds}
                      onChange={(e) => setCountdownSeconds(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <details className="rounded-xl border border-border bg-elevated/20 p-4">
                <summary className="cursor-pointer text-xs font-medium text-fg">
                  More workspace &amp; platform gates
                </summary>
                <div className="mt-3 divide-y divide-border rounded-xl border border-border bg-elevated/30">
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-workspace-writes-paused"
                      checked={workspaceWritesPaused}
                      disabled={busy !== null}
                      onCheckedChange={setWorkspaceWritesPaused}
                      label="Preview workspace writes paused"
                      description="Blocks authenticated transfer, dropbox, room, and batch creation in your sandbox."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-api-keys-paused"
                      checked={apiKeysPaused}
                      disabled={busy !== null}
                      onCheckedChange={setApiKeysPaused}
                      label="Preview API keys paused"
                      description="Includes api_keys_paused when published live."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-non-critical-emails-paused"
                      checked={nonCriticalEmailsPaused}
                      disabled={busy !== null}
                      onCheckedChange={setNonCriticalEmailsPaused}
                      label="Preview non-critical emails paused"
                      description="Includes non_critical_emails_paused when published live."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-pow-strict-mode"
                      checked={powStrictMode}
                      disabled={busy !== null}
                      onCheckedChange={setPowStrictMode}
                      label="Preview strict PoW (+4 bits)"
                      description="Raises PoW difficulty during your sandbox session."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-show-public-pricing"
                      checked={showPublicPricing}
                      disabled={busy !== null}
                      onCheckedChange={setShowPublicPricing}
                      label="Preview paid plan prices publicly"
                      description="When off, Pro and Team show Coming soon on /pricing and /app/billing."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-show-billing-interval-toggle"
                      checked={showBillingIntervalToggle}
                      disabled={busy !== null}
                      onCheckedChange={setShowBillingIntervalToggle}
                      label="Preview Monthly / Yearly billing toggle"
                      description="Displays when paid plan prices are visible."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-beta-feedback-enabled"
                      checked={betaFeedbackEnabled}
                      disabled={busy !== null}
                      onCheckedChange={setBetaFeedbackEnabled}
                      label="Preview beta feedback forms enabled"
                      description="Shows or hides /feedback, the workspace card, and modal trigger."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-access-codes-enabled"
                      checked={accessCodesEnabled}
                      disabled={busy !== null}
                      onCheckedChange={setAccessCodesEnabled}
                      label="Preview partner access codes enabled"
                      description="Shows or hides access code redemption on /app/billing."
                    />
                  </div>
                  <div className="p-3.5">
                    <Switch
                      id="sandbox-early-access-requests-enabled"
                      checked={earlyAccessRequestsEnabled}
                      disabled={busy !== null}
                      onCheckedChange={setEarlyAccessRequestsEnabled}
                      label="Preview early access requests enabled"
                      description="Shows or hides the inline early access request form on /contact."
                    />
                  </div>
                </div>
              </details>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size="sm"
                  loading={busy === "save"}
                  disabled={busy !== null}
                >
                  {sandbox ? "Update Sandbox" : "Start Sandbox"}
                </Button>
                {sandbox && (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => setPublishModalOpen(true)}
                    >
                      Publish Draft to Live
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={busy === "exit"}
                      disabled={busy !== null}
                      onClick={() => void handleExitSandbox()}
                    >
                      Discard &amp; Exit Sandbox
                    </Button>
                  </>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Live vs Draft Diff Summary */}
        <Card>
          <CardHeader>
            <CardTitle>Live vs. Sandbox diff</CardTitle>
            <CardDescription>
              Quick comparison before publishing site-wide settings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="rounded-lg border border-border bg-elevated/40 p-3">
              <p className="font-medium text-muted">Announcement banner</p>
              <p className="mt-1 text-fg-secondary">
                Live: {liveSettings.announcementBanner ?? "None"} (
                {liveSettings.announcementAudience})
              </p>
              <p className="mt-0.5 font-medium text-fg">
                Draft: {announcementBanner.trim() || "None"} ({announcementLevel}
                {" · "}
                {announcementAudience})
              </p>
            </div>
            <div className="rounded-lg border border-border bg-elevated/40 p-3">
              <p className="font-medium text-muted">Traffic pauses</p>
              <p className="mt-1 text-fg-secondary">
                Live: Signups {liveSettings.signupsPaused ? "Paused" : "Open"} ·
                Guests {liveSettings.guestUploadsPaused ? "Paused" : "Open"} ·
                Workspace{" "}
                {liveSettings.workspaceWritesPaused ? "Paused" : "Open"}
              </p>
              <p className="mt-0.5 font-medium text-fg">
                Draft: Signups {signupsPaused ? "Paused" : "Open"} · Guests{" "}
                {guestUploadsPaused ? "Paused" : "Open"} · Workspace{" "}
                {workspaceWritesPaused ? "Paused" : "Open"} · API{" "}
                {apiKeysPaused ? "Paused" : "Open"} · Strict PoW{" "}
                {powStrictMode ? "On" : "Off"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-elevated/40 p-3">
              <p className="font-medium text-muted">Maintenance Mode</p>
              <p className="mt-1 text-fg-secondary">
                Live:{" "}
                {liveSettings.maintenanceMode
                  ? `Enabled (${liveSettings.maintenanceScope})`
                  : "Off"}
              </p>
              <p className="mt-0.5 font-medium text-fg">
                Draft:{" "}
                {maintenanceMode
                  ? `Enabled (${maintenanceScope}, ${countdownSeconds}s)`
                  : "Off"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-elevated/40 p-3">
              <p className="font-medium text-muted">Pricing, beta &amp; site features</p>
              <p className="mt-1 text-fg-secondary">
                Live: Prices{" "}
                {liveSettings.showPublicPricing ? "Visible" : "Hidden"} · Toggle{" "}
                {liveSettings.showBillingIntervalToggle ? "Visible" : "Hidden"} · Feedback{" "}
                {liveSettings.betaFeedbackEnabled ? "On" : "Off"} · Codes{" "}
                {liveSettings.accessCodesEnabled ? "On" : "Off"} · Early access{" "}
                {liveSettings.earlyAccessRequestsEnabled ? "On" : "Off"}
              </p>
              <p className="mt-0.5 font-medium text-fg">
                Draft: Prices {showPublicPricing ? "Visible" : "Hidden"} ·
                Toggle {showBillingIntervalToggle ? "Visible" : "Hidden"} ·
                Feedback {betaFeedbackEnabled ? "On" : "Off"} · Codes{" "}
                {accessCodesEnabled ? "On" : "Off"} · Early access{" "}
                {earlyAccessRequestsEnabled ? "On" : "Off"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-elevated/40 p-3">
              <p className="font-medium text-muted">Plan tier preview</p>
              <p className="mt-1 text-fg">
                {previewPlanTier ? previewPlanTier : "Unmodified"} (never
                published)
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Publish Confirmation Modal */}
      <Modal
        isOpen={publishModalOpen}
        onClose={() => {
          if (busy === null) setPublishModalOpen(false);
        }}
        title="Publish Sandbox draft to live?"
        description="Site-wide draft settings (announcement banner, signup/guest-upload pauses, and maintenance mode if toggled) will become live immediately. Your personal preview plan tier is never published."
        preventClose={busy !== null}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => setPublishModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={maintenanceMode ? "danger" : "primary"}
              size="sm"
              loading={busy === "publish"}
              onClick={() => void handleConfirmPublish()}
            >
              Confirm Publish
            </Button>
          </div>
        }
      >
        {maintenanceMode && (
          <div className="space-y-3">
            <p className="text-sm text-fg-secondary">
              Publishing Maintenance Mode starts a {countdownSeconds}s
              live countdown banner for active users before engaging the 503
              lockout screen.
            </p>
            <Checkbox
              id="publish-revoke-sessions"
              label="Revoke non-operator sessions when lockout engages"
              description="Verified operator sessions are preserved."
              checked={publishRevokeSessions}
              onChange={(e) => setPublishRevokeSessions(e.target.checked)}
            />
          </div>
        )}
      </Modal>

      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => setStepUpOpen(false)}
        actionDescription="Confirm your operator identity before publishing Maintenance Mode to live traffic."
        onVerified={async () => {
          setStepUpOpen(false);
          await handleConfirmPublish();
        }}
      />
    </div>
  );
}
