"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { redirectIfOperatorUnlockRequired } from "@/components/operator/operator-fetch";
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
  CopyButton,
  Input,
  Modal,
  SectionHeader,
  Select,
  Switch,
  useToast,
} from "@/components/ui";
import type {
  OperatorAccessCodesListResult,
  OperatorAccessCodeSummary,
} from "@/lib/operator/access-codes";
import { formatShortTimestamp } from "@/lib/operator/format";
import type {
  SignupAutoCodeAudience,
  SystemSettings,
} from "@/lib/operator/settings";

interface OperatorAccessCodesConsoleProps {
  initialData: OperatorAccessCodesListResult;
  initialSettings?: SystemSettings;
}

type PendingStepUpAction =
  | { kind: "create" }
  | { kind: "revoke"; code: OperatorAccessCodeSummary }
  | { kind: "save_auto_settings" };

type SourceFilterTab = "all" | "manual" | "signup_auto";

function makeClientCode(prefix = "GW"): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `${prefix}-${hex}`;
}

function getCodeStatus(
  item: OperatorAccessCodeSummary,
  nowMs: number,
): { label: string; variant: "success" | "warning" | "danger" | "neutral" } {
  if (item.revoked_at) {
    return { label: "Revoked", variant: "danger" };
  }
  if (item.expires_at && Date.parse(item.expires_at) <= nowMs) {
    return { label: "Expired", variant: "warning" };
  }
  if (item.redemption_count >= item.max_redemptions) {
    return { label: "Limit reached", variant: "neutral" };
  }
  return { label: "Active", variant: "success" };
}

export function OperatorAccessCodesConsole({
  initialData,
  initialSettings,
}: OperatorAccessCodesConsoleProps) {
  const router = useRouter();
  const toast = useToast();

  const [data, setData] = useState<OperatorAccessCodesListResult>(initialData);
  const [sourceFilter, setSourceFilter] = useState<SourceFilterTab>("all");
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Auto-signup code settings state
  const masterCodesEnabled = initialSettings?.accessCodesEnabled ?? true;
  const [autoEnabled, setAutoEnabled] = useState<boolean>(
    initialSettings?.signupAutoCodeEnabled ?? false,
  );
  const [autoTier, setAutoTier] = useState<"pro" | "team">(
    initialSettings?.signupAutoCodeTier ?? "pro",
  );
  const [autoDurationDays, setAutoDurationDays] = useState<string>(
    String(initialSettings?.signupAutoCodeDurationDays ?? 7),
  );
  const [autoPrefix, setAutoPrefix] = useState<string>(
    initialSettings?.signupAutoCodePrefix ?? "BETA",
  );
  const [autoAudience, setAutoAudience] = useState<SignupAutoCodeAudience>(
    initialSettings?.signupAutoCodeAudience ?? "beta_only",
  );
  const [autoDomainsDraft, setAutoDomainsDraft] = useState<string>(
    (initialSettings?.signupAutoCodeAllowedDomains ?? []).join(", "),
  );
  const [autoClaimWindowDays, setAutoClaimWindowDays] = useState<string>(
    initialSettings?.signupAutoCodeClaimWindowDays !== null &&
      initialSettings?.signupAutoCodeClaimWindowDays !== undefined
      ? String(initialSettings.signupAutoCodeClaimWindowDays)
      : "",
  );
  const [autoMaxIssued, setAutoMaxIssued] = useState<string>(
    initialSettings?.signupAutoCodeMaxIssued !== null &&
      initialSettings?.signupAutoCodeMaxIssued !== undefined
      ? String(initialSettings.signupAutoCodeMaxIssued)
      : "",
  );
  const [autoSkipOrgInvites, setAutoSkipOrgInvites] = useState<boolean>(
    initialSettings?.signupAutoCodeSkipOrgInvites ?? true,
  );
  const [savingAutoSettings, setSavingAutoSettings] = useState(false);

  // Create form state
  const [codeValue, setCodeValue] = useState("");
  const [labelValue, setLabelValue] = useState("");
  const [planTier, setPlanTier] = useState<"pro" | "team">("team");
  const [durationDays, setDurationDays] = useState("90");
  const [maxRedemptions, setMaxRedemptions] = useState("10");
  const [expiresLocal, setExpiresLocal] = useState("");
  const [creating, setCreating] = useState(false);

  // Revoke modal + step-up state
  const [revokeTarget, setRevokeTarget] =
    useState<OperatorAccessCodeSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [pendingStepUp, setPendingStepUp] =
    useState<PendingStepUpAction | null>(null);

  async function refreshCodes() {
    setLoading(true);
    try {
      const res = await fetch("/api/operator/codes", { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as
        | (OperatorAccessCodesListResult & {
            ok?: boolean;
            code?: string;
            error?: string;
          })
        | null;
      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/codes")
      ) {
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to load access codes.");
      }
      setData(payload);
      setNowMs(Date.now());
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to refresh access codes.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function submitCreateCode() {
    setErrorBanner(null);
    setCreating(true);
    try {
      let expiresIso: string | null = null;
      if (expiresLocal.trim()) {
        const parsed = new Date(expiresLocal.trim());
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("Invalid code expiration date.");
        }
        expiresIso = parsed.toISOString();
      }

      const res = await fetch("/api/operator/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: codeValue,
          label: labelValue,
          plan_tier: planTier,
          duration_days: Number.parseInt(durationDays, 10),
          max_redemptions: Number.parseInt(maxRedemptions, 10),
          expires_at: expiresIso,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: OperatorAccessCodeSummary | string;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(
          res,
          payload && typeof payload.code === "string"
            ? { code: payload.code }
            : null,
          router,
          "/operator/codes",
        )
      ) {
        return;
      }

      if (
        res.status === 403 &&
        payload &&
        typeof payload.code === "string" &&
        payload.code === "STEP_UP_REQUIRED"
      ) {
        setPendingStepUp({ kind: "create" });
        setStepUpOpen(true);
        return;
      }

      if (!res.ok || !payload?.ok || typeof payload.code === "string") {
        throw new Error(payload?.error ?? "Unable to create access code.");
      }

      toast.success(
        "Access code created",
        `${payload.code?.code ?? codeValue.trim()} is active for ${durationDays} days.`,
      );
      setCodeValue("");
      setLabelValue("");
      setExpiresLocal("");
      await refreshCodes();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to create access code.";
      setErrorBanner(msg);
      toast.error("Create failed", msg);
    } finally {
      setCreating(false);
    }
  }

  async function executeRevokeCode(item: OperatorAccessCodeSummary) {
    setRevoking(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/operator/codes/${encodeURIComponent(item.id)}/revoke`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string | OperatorAccessCodeSummary;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(
          res,
          payload && typeof payload.code === "string"
            ? { code: payload.code }
            : null,
          router,
          "/operator/codes",
        )
      ) {
        return;
      }

      if (
        res.status === 403 &&
        payload &&
        typeof payload.code === "string" &&
        payload.code === "STEP_UP_REQUIRED"
      ) {
        setRevokeTarget(null);
        setPendingStepUp({ kind: "revoke", code: item });
        setStepUpOpen(true);
        return;
      }

      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Unable to revoke access code.");
      }

      toast.info("Access code revoked", `${item.code} can no longer be redeemed.`);
      setRevokeTarget(null);
      await refreshCodes();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to revoke access code.";
      setErrorBanner(msg);
      toast.error("Revoke failed", msg);
    } finally {
      setRevoking(false);
    }
  }

  async function submitSaveAutoSettings() {
    setSavingAutoSettings(true);
    setErrorBanner(null);
    try {
      const parsedDuration = Number.parseInt(autoDurationDays, 10);
      const parsedClaim = autoClaimWindowDays.trim()
        ? Number.parseInt(autoClaimWindowDays.trim(), 10)
        : null;
      const parsedMaxIssued = autoMaxIssued.trim()
        ? Number.parseInt(autoMaxIssued.trim(), 10)
        : null;
      const allowedDomains = autoDomainsDraft
        .split(/[\n,]+/)
        .map((d) => d.trim().toLowerCase().replace(/^@+/, ""))
        .filter(Boolean);

      const res = await fetch("/api/operator/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signup_auto_code_enabled: autoEnabled,
          signup_auto_code_tier: autoTier,
          signup_auto_code_duration_days: Number.isFinite(parsedDuration)
            ? parsedDuration
            : 7,
          signup_auto_code_prefix: autoPrefix.trim() || "BETA",
          signup_auto_code_audience: autoAudience,
          signup_auto_code_allowed_domains: allowedDomains,
          signup_auto_code_claim_window_days: parsedClaim,
          signup_auto_code_max_issued: parsedMaxIssued,
          signup_auto_code_skip_org_invites: autoSkipOrgInvites,
        }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
      } | null;

      if (
        redirectIfOperatorUnlockRequired(res, payload, router, "/operator/codes")
      ) {
        return;
      }
      if (res.status === 403 && payload?.code === "STEP_UP_REQUIRED") {
        setPendingStepUp({ kind: "save_auto_settings" });
        setStepUpOpen(true);
        return;
      }
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error ?? "Unable to save automatic signup code rule.",
        );
      }

      toast.success(
        "Signup trial code rule saved",
        autoEnabled
          ? `New eligible signups receive ${autoDurationDays}-day ${autoTier === "team" ? "Team" : "Pro"} codes.`
          : "Automatic signup code issuance is turned off.",
      );
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to save automatic signup code settings.";
      setErrorBanner(msg);
      toast.error("Save failed", msg);
    } finally {
      setSavingAutoSettings(false);
    }
  }

  const visibleCodes = data.codes.filter((item) => {
    const src = item.source ?? "manual";
    if (sourceFilter === "all") return true;
    return src === sourceFilter;
  });

  const autoIssuedCount = data.auto_stats?.total_issued ?? 0;
  const autoRedeemedCount = data.auto_stats?.total_redeemed ?? 0;

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Tenants & Resources"
        title="Partner & Trial Access Codes"
        description="Issue shareable Pro or Team trial codes (for example for CPA tax season testers or partner firms). Users can redeem codes anytime in Billing."
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void refreshCodes()}
          >
            Refresh
          </Button>
        }
      />

      {data.migration_required && (
        <AlertBanner
          variant="warning"
          title="Database migration 0046 required"
        >
          Run <code>migrations/0046_sentinel_feedback_and_access_codes.sql</code>{" "}
          in Supabase or <code>npm run db:migrate</code> to enable partner and
          trial access codes.
        </AlertBanner>
      )}

      {errorBanner && (
        <AlertBanner
          variant="danger"
          onDismiss={() => setErrorBanner(null)}
        >
          {errorBanner}
        </AlertBanner>
      )}

      {initialSettings && (
        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle>Automatic signup trial codes</CardTitle>
              <CardDescription>
                Automatically generate a single-use code locked strictly to each
                new user&apos;s ID and deliver it in both their welcome email and
                in-app Billing page.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neutral" size="sm">
                Auto: {autoIssuedCount} issued · {autoRedeemedCount} redeemed
              </Badge>
              <Badge
                variant={
                  !masterCodesEnabled
                    ? "warning"
                    : autoEnabled
                      ? "success"
                      : "neutral"
                }
                size="sm"
              >
                {!masterCodesEnabled
                  ? "Paused by master switch"
                  : autoEnabled
                    ? "Active"
                    : "Off"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {!masterCodesEnabled && (
              <AlertBanner
                variant="warning"
                title="Master access code switch is currently OFF"
              >
                <p>
                  No signup codes will be issued while{" "}
                  <strong>Allow partner / trial access code redemption</strong>{" "}
                  is turned off in{" "}
                  <Link
                    href="/operator/controls"
                    className="font-medium underline"
                  >
                    Site Controls
                  </Link>
                  .
                </p>
              </AlertBanner>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitSaveAutoSettings();
              }}
              className="space-y-4"
            >
              <div className="rounded-xl border border-border bg-elevated/30 p-4">
                <Switch
                  id="toggle-signup-auto-codes"
                  checked={autoEnabled}
                  disabled={savingAutoSettings || data.migration_required}
                  onCheckedChange={setAutoEnabled}
                  label="Enable automatic single-use codes on signup"
                  description="When enabled (and the master switch is on), eligible new signups receive a unique code locked to their account."
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Select
                  id="auto-code-tier"
                  label="Plan granted"
                  value={autoTier}
                  onChange={(e) =>
                    setAutoTier(e.target.value === "team" ? "team" : "pro")
                  }
                >
                  <option value="pro">Pro (default)</option>
                  <option value="team">Team (3 seats, BYOS &amp; org rules)</option>
                </Select>
                <Input
                  id="auto-code-duration"
                  label="Trial duration (days)"
                  type="number"
                  required
                  min={1}
                  max={365}
                  value={autoDurationDays}
                  onChange={(e) => setAutoDurationDays(e.target.value)}
                />
                <Input
                  id="auto-code-prefix"
                  label="Code prefix"
                  type="text"
                  required
                  maxLength={8}
                  value={autoPrefix}
                  onChange={(e) => setAutoPrefix(e.target.value)}
                  placeholder="BETA"
                />
                <Select
                  id="auto-code-audience"
                  label="Who receives a code"
                  value={autoAudience}
                  onChange={(e) =>
                    setAutoAudience(e.target.value as SignupAutoCodeAudience)
                  }
                >
                  <option value="beta_only">Beta signups only</option>
                  <option value="all_signups">All new signups</option>
                  <option value="allowed_domains">
                    Specific email domains only
                  </option>
                </Select>
                <Input
                  id="auto-code-claim-window"
                  label="Claim window (days, optional)"
                  type="number"
                  min={1}
                  max={365}
                  value={autoClaimWindowDays}
                  onChange={(e) => setAutoClaimWindowDays(e.target.value)}
                  placeholder="14 (blank = never expires)"
                />
                <Input
                  id="auto-code-max-issued"
                  label="Max total codes issued (optional)"
                  type="number"
                  min={1}
                  max={100000}
                  value={autoMaxIssued}
                  onChange={(e) => setAutoMaxIssued(e.target.value)}
                  placeholder="Unlimited"
                />
              </div>

              {autoAudience === "allowed_domains" && (
                <Input
                  id="auto-code-allowed-domains"
                  label="Allowed email domains (comma-separated)"
                  type="text"
                  value={autoDomainsDraft}
                  onChange={(e) => setAutoDomainsDraft(e.target.value)}
                  placeholder="cpafirm.com, partnerlaw.org"
                  hint="Only accounts signing up with these domains will automatically receive a code."
                />
              )}

              <Checkbox
                id="auto-code-skip-org-invites"
                checked={autoSkipOrgInvites}
                onChange={(e) => setAutoSkipOrgInvites(e.target.checked)}
                label="Skip users who sign up via a Team organization invite"
                description="Teammates joining an existing Team org already inherit team access and don't need a solo trial code."
              />

              <div className="flex justify-end border-t border-border pt-4">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={savingAutoSettings}
                  disabled={data.migration_required}
                  className="w-full sm:w-auto"
                >
                  Save auto-issue rule
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Create Code Form */}
      <Card>
        <CardHeader>
          <CardTitle>Create access code</CardTitle>
          <CardDescription>
            Each redemption grants a timed account entitlement override and is
            recorded in the governance audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitCreateCode();
            }}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Input
                  label="Access code"
                  type="text"
                  required
                  maxLength={32}
                  value={codeValue}
                  onChange={(e) => setCodeValue(e.target.value)}
                  placeholder="TAXSEASON-2027"
                />
                <button
                  type="button"
                  onClick={() => setCodeValue(makeClientCode("BETA"))}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Generate random code
                </button>
              </div>
              <Input
                label="Campaign / firm label"
                type="text"
                required
                maxLength={120}
                value={labelValue}
                onChange={(e) => setLabelValue(e.target.value)}
                placeholder="Local CPA Tax Season Pilot"
              />
              <Select
                label="Plan granted"
                value={planTier}
                onChange={(e) =>
                  setPlanTier(e.target.value === "pro" ? "pro" : "team")
                }
              >
                <option value="team">Team (3 seats, BYOS &amp; org rules)</option>
                <option value="pro">Pro (solo firm unlimited limits)</option>
              </Select>
              <Input
                label="Trial duration (days)"
                type="number"
                required
                min={1}
                max={365}
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
              />
              <Input
                label="Max redemptions"
                type="number"
                required
                min={1}
                max={10000}
                value={maxRedemptions}
                onChange={(e) => setMaxRedemptions(e.target.value)}
              />
              <Input
                label="Code expires (optional)"
                type="datetime-local"
                value={expiresLocal}
                onChange={(e) => setExpiresLocal(e.target.value)}
              />
            </div>

            <div className="flex justify-end border-t border-border pt-4">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={creating}
                disabled={data.migration_required}
                className="w-full sm:w-auto"
              >
                Create access code
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Active & Past Codes */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Issued access codes</CardTitle>
            <CardDescription>
              {visibleCodes.length} shown ({data.codes.length} loaded).
            </CardDescription>
          </div>
          <div className="inline-flex rounded-lg border border-border bg-canvas p-0.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "manual", label: "Manual" },
                { id: "signup_auto", label: "Auto (Signup)" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={sourceFilter === tab.id}
                onClick={() => setSourceFilter(tab.id)}
                className={`cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  sourceFilter === tab.id
                    ? "bg-surface text-fg shadow-xs ring-1 ring-border-strong"
                    : "text-muted hover:text-fg"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {visibleCodes.length === 0 ? (
            <p className="py-4 text-xs text-muted">
              No access codes match this filter yet.
            </p>
          ) : (
            <div className="space-y-3">
              {visibleCodes.map((item) => {
                const status = getCodeStatus(item, nowMs);
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-xs font-semibold text-fg">
                          {item.code}
                        </code>
                        <Badge variant={status.variant} size="sm">
                          {status.label}
                        </Badge>
                        <Badge variant="accent" size="sm">
                          {item.plan_tier === "team" ? "Team" : "Pro"} ·{" "}
                          {item.duration_days}d
                        </Badge>
                        {item.source === "signup_auto" && (
                          <Badge variant="neutral" size="sm">
                            Auto (Signup)
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm font-medium text-fg">
                        {item.label}
                      </p>
                      <p className="text-xs text-muted">
                        Redeemed {item.redemption_count} /{" "}
                        {item.max_redemptions} · Created{" "}
                        {formatShortTimestamp(item.created_at)}
                        {item.expires_at
                          ? ` · Code expires ${formatShortTimestamp(item.expires_at)}`
                          : ""}
                        {item.assigned_user_email && (
                          <>
                            {" "}
                            · Locked to{" "}
                            <Link
                              href={`/operator/users?q=${encodeURIComponent(item.assigned_user_email)}`}
                              className="font-medium text-accent underline hover:text-accent-hover"
                            >
                              {item.assigned_user_email}
                            </Link>
                          </>
                        )}
                      </p>
                      {item.redemptions && item.redemptions.length > 0 && (
                        <details className="pt-1">
                          <summary className="cursor-pointer text-xs font-medium text-accent hover:underline">
                            View {item.redemptions.length} redeemer
                            {item.redemptions.length === 1 ? "" : "s"}
                          </summary>
                          <ul className="mt-2 space-y-1 rounded-lg border border-border bg-surface p-2.5 text-xs">
                            {item.redemptions.map((red) => (
                              <li
                                key={`${item.id}-${red.user_id}`}
                                className="flex flex-wrap items-center justify-between gap-2"
                              >
                                <Link
                                  href={`/operator/users?q=${encodeURIComponent(red.email)}`}
                                  className="font-medium text-accent underline hover:text-accent-hover"
                                >
                                  {red.email}
                                </Link>
                                <span className="text-muted">
                                  {formatShortTimestamp(red.redeemed_at)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                      <CopyButton
                        value={item.code}
                        label="Copy code"
                        copiedLabel="Copied"
                        size="sm"
                      />
                      {!item.revoked_at && (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => setRevokeTarget(item)}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Revoke Confirmation Modal */}
      <Modal
        isOpen={Boolean(revokeTarget)}
        onClose={() => {
          if (!revoking) setRevokeTarget(null);
        }}
        eyebrow="Revoke Access Code"
        title="Revoke this access code?"
        description="Existing users who already redeemed this code keep their current expiration, but no new redemptions will succeed."
        preventClose={revoking}
      >
        {revokeTarget && (
          <div className="space-y-4">
            <p className="text-xs text-fg-secondary">
              Code <code className="font-mono font-semibold text-fg">{revokeTarget.code}</code> ({revokeTarget.label})
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={revoking}
                onClick={() => setRevokeTarget(null)}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={revoking}
                onClick={() => void executeRevokeCode(revokeTarget)}
                className="w-full sm:w-auto"
              >
                Revoke code
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Step-Up Re-Auth Modal */}
      <OperatorStepUpModal
        isOpen={stepUpOpen}
        onClose={() => {
          setStepUpOpen(false);
          setPendingStepUp(null);
        }}
        actionDescription="Confirm your operator identity to create or revoke partner access codes."
        onVerified={async () => {
          setStepUpOpen(false);
          const action = pendingStepUp;
          setPendingStepUp(null);
          if (action?.kind === "create") {
            await submitCreateCode();
          } else if (action?.kind === "revoke") {
            await executeRevokeCode(action.code);
          } else if (action?.kind === "save_auto_settings") {
            await submitSaveAutoSettings();
          }
        }}
      />
    </div>
  );
}
