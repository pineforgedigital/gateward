"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ProgressBar,
  SectionHeader,
} from "@/components/ui";
import type { UserUsageSummary } from "@/lib/entitlements/enforce";
import {
  getPlanLimits,
  PLAN_CATALOG,
  PLAN_TIERS,
  type PlanLimits,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { formatBytes } from "@/lib/transfers/format";

interface BillingConsoleProps {
  initialPlanTier: PlanTier;
  initialPlanUpdatedAt: string;
  initialUsage: UserUsageSummary;
  devSimulatorEnabled: boolean;
  billingProviderName: string;
  hasBillingCustomer?: boolean;
}

function formatLimitCount(limit: number | null): string {
  return limit === null ? "Unlimited" : String(limit);
}

function MeterCard({
  label,
  current,
  limit,
  unitSuffix,
}: {
  label: string;
  current: number;
  limit: number | null;
  unitSuffix?: string;
}) {
  const max = limit ?? Math.max(current, 1);
  const clampedValue = limit === null ? 1 : Math.min(current, limit);
  const progressMax = limit === null ? 100 : max;
  const displayValue = limit === null ? (current > 0 ? 15 : 0) : clampedValue;
  const ratio = limit ? current / Math.max(1, limit) : 0;
  const variant =
    ratio >= 0.9 ? "danger" : ratio >= 0.75 ? "warning" : "accent";

  return (
    <div className="rounded-md border border-border bg-canvas p-4">
      <ProgressBar
        label={label}
        detail={`${current} / ${formatLimitCount(limit)}${unitSuffix ? ` ${unitSuffix}` : ""}`}
        value={displayValue}
        max={progressMax}
        variant={variant}
      />
    </div>
  );
}

export function BillingConsole({
  initialPlanTier,
  initialPlanUpdatedAt,
  initialUsage,
  devSimulatorEnabled,
  billingProviderName,
  hasBillingCustomer = false,
}: BillingConsoleProps) {
  const router = useRouter();
  const [planTier, setPlanTier] = useState<PlanTier>(initialPlanTier);
  const [planUpdatedAt, setPlanUpdatedAt] = useState(initialPlanUpdatedAt);
  const [usage, setUsage] = useState<UserUsageSummary>(initialUsage);
  const [switchingTier, setSwitchingTier] = useState<PlanTier | null>(null);
  const [stripeBusy, setStripeBusy] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const limits: PlanLimits = getPlanLimits(planTier);

  async function handleDevSwitch(targetTier: PlanTier) {
    if (switchingTier || targetTier === planTier) return;
    setSwitchingTier(targetTier);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/billing/dev-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier: targetTier }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        plan_tier?: PlanTier;
        plan_updated_at?: string;
        usage?: UserUsageSummary;
      } | null;

      if (!res.ok || !json?.plan_tier) {
        throw new Error(json?.error ?? "Failed to switch plan tier.");
      }

      setPlanTier(json.plan_tier);
      if (json.plan_updated_at) setPlanUpdatedAt(json.plan_updated_at);
      if (json.usage) setUsage(json.usage);
      setStatusMessage(
        `Switched workspace plan to ${getPlanLimits(json.plan_tier).displayName}.`,
      );
      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not switch plan tier.",
      );
    } finally {
      setSwitchingTier(null);
    }
  }

  async function handleStripeCheckout(targetTier: "pro" | "team") {
    if (stripeBusy) return;
    setStripeBusy(`checkout-${targetTier}`);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier: targetTier }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        checkout_url?: string | null;
      } | null;
      if (!res.ok) {
        throw new Error(json?.error ?? "Unable to start Stripe checkout.");
      }
      if (json?.checkout_url) {
        window.location.assign(json.checkout_url);
      } else {
        router.refresh();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to start Stripe checkout.",
      );
    } finally {
      setStripeBusy(null);
    }
  }

  async function handleOpenPortal() {
    if (stripeBusy) return;
    setStripeBusy("portal");
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        portal_url?: string;
      } | null;
      if (!res.ok || !json?.portal_url) {
        throw new Error(json?.error ?? "Unable to open Stripe Billing Portal.");
      }
      window.location.assign(json.portal_url);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to open Stripe Billing Portal.",
      );
    } finally {
      setStripeBusy(null);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Subscription & Quotas"
        title="Billing & Plan Entitlements"
        description="Core browser encryption, Delete after viewing, passkeys, passcode locks, and 6-digit email verification are included on every plan."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="accent">Current Plan: {limits.displayName}</Badge>
            <Link
              href="/pricing"
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              Public Pricing
            </Link>
          </div>
        }
      />

      <Card>
        <CardContent className="space-y-6">
          <dl className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-md border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Max transfer size
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {formatBytes(limits.maxTransferSizeBytes)}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Max retention window
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {`${Math.round(limits.maxTtlSeconds / 86_400)} days`}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Custom branding
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {limits.customBranding ? "Enabled" : "Pro / Team"}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Active storage
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-accent">
                {formatBytes(usage.activeStorageBytes)}
              </dd>
            </div>
          </dl>

          <div className="space-y-3">
            <h2 className="text-xs font-semibold text-muted">
              Live workspace quota usage
            </h2>
            <div className="grid gap-3 md:grid-cols-3">
              <MeterCard
                label="Active Transfers"
                current={usage.activeTransfers}
                limit={limits.maxActiveTransfers}
              />
              <MeterCard
                label="Active File Requests"
                current={usage.activeDropboxes}
                limit={limits.maxActiveDropboxes}
              />
              <MeterCard
                label="Verified Contacts"
                current={usage.verifiedContacts}
                limit={limits.maxVerifiedContacts}
              />
            </div>
            <p className="font-mono text-[11px] text-muted">
              Adapter: {billingProviderName} · Plan updated{" "}
              {new Date(planUpdatedAt).toLocaleString()}
            </p>
          </div>
        </CardContent>
      </Card>

      {devSimulatorEnabled && (
        <Card className="border-accent/40">
          <CardHeader>
            <p className="text-xs font-medium text-accent">
              Local billing simulator (dev / E2E only)
            </p>
            <CardTitle>Switch plan tier instantly</CardTitle>
          </CardHeader>

          <CardContent className="space-y-5">
            <AlertBanner variant="info">
              Simulate Free, Pro, and Team upgrades locally without Stripe keys.
              Automatically disabled in production unless explicitly opted in.
            </AlertBanner>

            {errorMessage && (
              <AlertBanner
                variant="danger"
                onDismiss={() => setErrorMessage(null)}
              >
                {errorMessage}
              </AlertBanner>
            )}
            {statusMessage && (
              <AlertBanner
                variant="success"
                onDismiss={() => setStatusMessage(null)}
              >
                {statusMessage}
              </AlertBanner>
            )}

            <div className="grid gap-4 md:grid-cols-3">
              {PLAN_TIERS.map((tier) => {
                const info = PLAN_CATALOG[tier];
                const isCurrent = planTier === tier;
                const isPending = switchingTier === tier;
                return (
                  <div
                    key={tier}
                    className={`flex flex-col justify-between rounded-md border p-4 ${
                      isCurrent
                        ? "border-accent bg-accent/10"
                        : "border-border bg-canvas"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-sm font-semibold text-fg">
                          {info.displayName}
                        </span>
                        <span className="font-mono text-xs text-accent">
                          ${info.monthlyPriceUsd}/mo
                        </span>
                      </div>
                      <ul className="mt-3 space-y-1 text-xs text-muted">
                        <li>
                          Max payload: {formatBytes(info.maxTransferSizeBytes)}
                        </li>
                        <li>
                          Active transfers:{" "}
                          {formatLimitCount(info.maxActiveTransfers)}
                        </li>
                        <li>
                          Active File Requests:{" "}
                          {formatLimitCount(info.maxActiveDropboxes)}
                        </li>
                        <li>
                          Bundle cap: {info.maxFilesPerBundle} files · Seats:{" "}
                          {info.teamSeatAllowance}
                          {info.extraSeatMonthlyPriceUsd
                            ? ` (+$${info.extraSeatMonthlyPriceUsd}/extra)`
                            : ""}
                        </li>
                        <li>
                          Branding &amp; Audit Export:{" "}
                          {info.customBranding ? "Included" : "—"}
                        </li>
                      </ul>
                    </div>

                    <Button
                      type="button"
                      variant={isCurrent ? "outline" : "primary"}
                      size="sm"
                      fullWidth
                      disabled={isCurrent || switchingTier !== null}
                      loading={isPending}
                      onClick={() => void handleDevSwitch(tier)}
                      className="mt-4"
                    >
                      {isCurrent
                        ? "Active Tier"
                        : isPending
                          ? "Switching..."
                          : `Switch to ${info.displayName}`}
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {!devSimulatorEnabled && billingProviderName === "stripe" && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-accent">
                Subscription management
              </p>
              <CardTitle>Upgrade plan or manage billing</CardTitle>
            </div>
            {hasBillingCustomer && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={stripeBusy === "portal"}
                disabled={stripeBusy !== null}
                onClick={() => void handleOpenPortal()}
              >
                {stripeBusy === "portal"
                  ? "Opening Portal..."
                  : "Manage Billing Portal"}
              </Button>
            )}
          </CardHeader>

          <CardContent className="space-y-4">
            {errorMessage && (
              <AlertBanner
                variant="danger"
                onDismiss={() => setErrorMessage(null)}
              >
                {errorMessage}
              </AlertBanner>
            )}

            <div className="flex flex-wrap gap-3">
              {planTier === "free" && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={stripeBusy === "checkout-pro"}
                  disabled={stripeBusy !== null}
                  onClick={() => void handleStripeCheckout("pro")}
                >
                  {stripeBusy === "checkout-pro"
                    ? "Redirecting..."
                    : "Upgrade to Pro ($12/mo)"}
                </Button>
              )}
              {planTier !== "team" && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={stripeBusy === "checkout-team"}
                  disabled={stripeBusy !== null}
                  onClick={() => void handleStripeCheckout("team")}
                >
                  {stripeBusy === "checkout-team"
                    ? "Redirecting..."
                    : "Upgrade to Team ($29/mo)"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex flex-col gap-3 text-xs text-fg-secondary sm:flex-row sm:items-center sm:justify-between">
          <p className="leading-relaxed">
            Paid subscriptions renew automatically until canceled in Account
            Billing Settings and are non-refundable once billed. B2B Team
            workspaces are covered by our Data Processing Addendum.
          </p>
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 font-medium">
            <Link
              href="/legal/refunds"
              className="text-accent underline hover:text-accent-hover"
            >
              Refund &amp; Cancellation Policy
            </Link>
            <Link
              href="/legal/terms"
              className="text-accent underline hover:text-accent-hover"
            >
              Terms of Service
            </Link>
            <Link
              href="/legal/dpa"
              className="text-accent underline hover:text-accent-hover"
            >
              Data Processing Addendum
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
