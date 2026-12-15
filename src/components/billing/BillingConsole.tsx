"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  InAppStripeCheckoutModal,
  type InAppCheckoutIntent,
} from "@/components/billing/InAppStripeCheckoutModal";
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
  Select,
} from "@/components/ui";
import type { UserUsageSummary } from "@/lib/entitlements/enforce";
import {
  getEffectiveOrgSeatAllowance,
  getPlanLimits,
  PLAN_CATALOG,
  PLAN_TIERS,
  type PlanLimits,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { formatBytes } from "@/lib/transfers/format";

interface BillingConsoleProps {
  initialPlanTier: PlanTier;
  initialExtraTeamSeats?: number;
  initialPlanUpdatedAt: string;
  initialUsage: UserUsageSummary;
  devSimulatorEnabled: boolean;
  billingProviderName: string;
  hasBillingCustomer?: boolean;
  stripePublishableKey?: string | null;
}

const EXTRA_SEAT_OPTIONS = [0, 1, 2, 3, 5, 10, 15, 25] as const;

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
  initialExtraTeamSeats = 0,
  initialPlanUpdatedAt,
  initialUsage,
  devSimulatorEnabled,
  billingProviderName,
  hasBillingCustomer = false,
  stripePublishableKey = null,
}: BillingConsoleProps) {
  const router = useRouter();
  const refreshTimerRef = useRef<number | null>(null);
  const [planTier, setPlanTier] = useState<PlanTier>(initialPlanTier);
  const [extraTeamSeats, setExtraTeamSeats] = useState<number>(
    initialExtraTeamSeats,
  );
  const [selectedExtraSeats, setSelectedExtraSeats] = useState<number>(
    initialExtraTeamSeats,
  );
  const [billingInterval, setBillingInterval] = useState<"monthly" | "annual">(
    "monthly",
  );
  const [planUpdatedAt, setPlanUpdatedAt] = useState(initialPlanUpdatedAt);
  const [usage, setUsage] = useState<UserUsageSummary>(initialUsage);
  const [switchingTier, setSwitchingTier] = useState<PlanTier | null>(null);
  const [stripeBusy, setStripeBusy] = useState<string | null>(null);
  const [activeCheckoutIntent, setActiveCheckoutIntent] =
    useState<InAppCheckoutIntent | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (
      stripePublishableKey &&
      !devSimulatorEnabled &&
      typeof document !== "undefined" &&
      document.documentElement.dataset.stripeCsp !== "1"
    ) {
      window.location.replace(window.location.href);
    }
  }, [devSimulatorEnabled, stripePublishableKey]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const limits: PlanLimits = getPlanLimits(planTier);
  const effectiveSeatAllowance = getEffectiveOrgSeatAllowance(
    planTier,
    extraTeamSeats,
  );

  async function handleDevSwitch(
    targetTier: PlanTier,
    nextExtraSeats: number = targetTier === "team" ? selectedExtraSeats : 0,
  ) {
    const isUnchangedTeamSeats =
      targetTier === "team" &&
      planTier === "team" &&
      nextExtraSeats === extraTeamSeats;
    if (switchingTier || (targetTier === planTier && targetTier !== "team") || isUnchangedTeamSeats) {
      return;
    }
    setSwitchingTier(targetTier);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/billing/dev-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tier: targetTier,
          extra_seats: targetTier === "team" ? nextExtraSeats : 0,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: string;
        plan_tier?: PlanTier;
        extra_team_seats?: number;
        plan_updated_at?: string;
        usage?: UserUsageSummary;
      } | null;

      if (!res.ok || !json?.plan_tier) {
        throw new Error(json?.error ?? "Failed to switch plan tier.");
      }

      const resolvedExtra =
        json.plan_tier === "team" ? (json.extra_team_seats ?? nextExtraSeats) : 0;
      setPlanTier(json.plan_tier);
      setExtraTeamSeats(resolvedExtra);
      setSelectedExtraSeats(resolvedExtra);
      if (json.plan_updated_at) setPlanUpdatedAt(json.plan_updated_at);
      if (json.usage) setUsage(json.usage);
      setStatusMessage(
        json.plan_tier === "team"
          ? `Switched workspace plan to Team (${getEffectiveOrgSeatAllowance("team", resolvedExtra)} seats total).`
          : `Switched workspace plan to ${getPlanLimits(json.plan_tier).displayName}.`,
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
      if (stripePublishableKey) {
        const res = await fetch("/api/billing/subscription-intent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tier: targetTier,
            interval: billingInterval,
            extra_seats: targetTier === "team" ? selectedExtraSeats : 0,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          error?: string;
          client_secret?: string;
          subscription_id?: string;
          amount_due_cents?: number | null;
          currency?: string;
        } | null;
        if (!res.ok || !json?.client_secret || !json?.subscription_id) {
          throw new Error(
            json?.error ?? "Unable to initialize in-app Stripe checkout.",
          );
        }
        setActiveCheckoutIntent({
          tier: targetTier,
          interval: billingInterval,
          extraSeats: targetTier === "team" ? selectedExtraSeats : 0,
          clientSecret: json.client_secret,
          subscriptionId: json.subscription_id,
          amountDueCents:
            typeof json.amount_due_cents === "number"
              ? json.amount_due_cents
              : null,
          currency: json.currency ?? "usd",
        });
        return;
      }

      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tier: targetTier,
          interval: billingInterval,
          extra_seats: targetTier === "team" ? selectedExtraSeats : 0,
        }),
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
            <Badge variant="accent">
              Current Plan: {limits.displayName}
              {planTier === "team" ? ` · ${effectiveSeatAllowance} seats` : ""}
            </Badge>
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
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Max transfer size
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {formatBytes(limits.maxTransferSizeBytes)}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Max retention window
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {`${Math.round(limits.maxTtlSeconds / 86_400)} days`}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Custom branding
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {limits.customBranding ? "Enabled" : "Pro / Team"}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-canvas p-4">
              <dt className="text-xs font-medium text-muted">
                Team seat allowance
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-fg">
                {effectiveSeatAllowance}
                {planTier === "team" && extraTeamSeats > 0
                  ? ` (3 + ${extraTeamSeats})`
                  : ""}
              </dd>
            </div>
            <div className="rounded-lg border border-border bg-canvas p-4">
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
            <p className="text-xs text-muted">
              Plan updated{" "}
              {new Date(planUpdatedAt).toLocaleDateString("en-US", {
                timeZone: "UTC",
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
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

            <div className="flex flex-wrap items-end justify-between gap-4 rounded-lg border border-border bg-canvas p-4">
              <div>
                <p className="text-xs font-semibold text-fg">
                  Team extra seats add-on (+$9/mo per seat)
                </p>
                <p className="mt-0.5 text-xs text-fg-secondary">
                  Team includes 3 seats by default. Choose additional seats
                  below (total {3 + selectedExtraSeats} seats · $
                  {PLAN_CATALOG.team.monthlyPriceUsd +
                    selectedExtraSeats *
                      (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ?? 9)}
                  /mo).
                </p>
              </div>
              <div className="w-full sm:w-48">
                <Select
                  id="dev-extra-team-seats"
                  label="Extra Team seats"
                  value={String(selectedExtraSeats)}
                  onChange={(e) =>
                    setSelectedExtraSeats(Number.parseInt(e.target.value, 10) || 0)
                  }
                >
                  {EXTRA_SEAT_OPTIONS.map((count) => (
                    <option key={count} value={String(count)}>
                      {count === 0
                        ? "0 extra (3 seats)"
                        : `+${count} (${3 + count} seats)`}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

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
                const isTeamSeatsUpdate =
                  tier === "team" &&
                  planTier === "team" &&
                  selectedExtraSeats !== extraTeamSeats;
                const isCurrent = planTier === tier && !isTeamSeatsUpdate;
                const isPending = switchingTier === tier;
                const totalSeatsForCard =
                  tier === "team"
                    ? info.teamSeatAllowance + selectedExtraSeats
                    : info.teamSeatAllowance;
                const priceForCard =
                  tier === "team"
                    ? info.monthlyPriceUsd +
                      selectedExtraSeats * (info.extraSeatMonthlyPriceUsd ?? 9)
                    : info.monthlyPriceUsd;
                return (
                  <div
                    key={tier}
                    className={`flex flex-col justify-between rounded-lg border p-4 ${
                      planTier === tier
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
                          ${priceForCard}/mo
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
                          {totalSeatsForCard}
                          {info.extraSeatMonthlyPriceUsd
                            ? ` (+$${info.extraSeatMonthlyPriceUsd}/extra)`
                            : ""}
                        </li>
                        <li>
                          Branding &amp; Audit Export:{" "}
                          {info.customBranding ? "Included" : "–"}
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
                      onClick={() =>
                        void handleDevSwitch(
                          tier,
                          tier === "team" ? selectedExtraSeats : 0,
                        )
                      }
                      className="mt-4"
                    >
                      {isCurrent
                        ? "Active Tier"
                        : isPending
                          ? "Switching..."
                          : isTeamSeatsUpdate
                            ? `Update Team (${totalSeatsForCard} seats)`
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
            {statusMessage && (
              <AlertBanner
                variant="success"
                onDismiss={() => setStatusMessage(null)}
              >
                {statusMessage}
              </AlertBanner>
            )}

            {planTier === "team" && !hasBillingCustomer ? (
              <AlertBanner
                variant="info"
                title="Active via account entitlement override"
              >
                Your workspace currently has full Team plan entitlements (
                {effectiveSeatAllowance} seats, 5.0 GiB transfers, 30-day
                retention, custom branding, and audit exports) with no recurring
                Stripe charge active.
              </AlertBanner>
            ) : (
              <div className="grid gap-4 rounded-lg border border-border bg-canvas p-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-fg">
                    Billing interval
                  </p>
                  <div className="inline-flex rounded-md border border-border bg-surface p-0.5">
                    <button
                      type="button"
                      aria-pressed={billingInterval === "monthly"}
                      onClick={() => setBillingInterval("monthly")}
                      className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${
                        billingInterval === "monthly"
                          ? "bg-accent text-accent-fg"
                          : "text-fg-secondary hover:text-fg"
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      aria-pressed={billingInterval === "annual"}
                      onClick={() => setBillingInterval("annual")}
                      className={`cursor-pointer rounded px-3 py-1 text-xs font-medium transition-colors ${
                        billingInterval === "annual"
                          ? "bg-accent text-accent-fg"
                          : "text-fg-secondary hover:text-fg"
                      }`}
                    >
                      Annual (save on Pro)
                    </button>
                  </div>
                </div>

                <div className="w-full sm:w-60 sm:justify-self-end">
                  <Select
                    id="stripe-extra-team-seats"
                    label="Extra Team seats (+$9/mo each)"
                    value={String(selectedExtraSeats)}
                    onChange={(e) =>
                      setSelectedExtraSeats(
                        Number.parseInt(e.target.value, 10) || 0,
                      )
                    }
                  >
                    {EXTRA_SEAT_OPTIONS.map((count) => (
                      <option key={count} value={String(count)}>
                        {count === 0
                          ? "0 extra seats (3 included)"
                          : `+${count} extra (${3 + count} seats)`}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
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
                    ? stripePublishableKey
                      ? "Preparing checkout..."
                      : "Redirecting..."
                    : billingInterval === "annual"
                      ? "Upgrade to Pro ($10/mo billed annually)"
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
                    ? stripePublishableKey
                      ? "Preparing checkout..."
                      : "Redirecting..."
                    : `Upgrade to Team ($${PLAN_CATALOG.team.monthlyPriceUsd + selectedExtraSeats * (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ?? 9)}/mo · ${3 + selectedExtraSeats} seats)`}
                </Button>
              )}
              {planTier === "team" && hasBillingCustomer && (
                <p className="text-xs text-fg-secondary">
                  Need more than {effectiveSeatAllowance} seats? Click Manage
                  Billing Portal above to adjust your active Team seat
                  quantity anytime.
                </p>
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

      {stripePublishableKey && (
        <InAppStripeCheckoutModal
          isOpen={activeCheckoutIntent !== null}
          publishableKey={stripePublishableKey}
          intent={activeCheckoutIntent}
          onClose={() => setActiveCheckoutIntent(null)}
          onSuccess={(tier) => {
            setActiveCheckoutIntent(null);
            setStatusMessage(
              `Payment confirmed for Gateward ${tier === "pro" ? "Pro" : "Team"}. Syncing your updated plan quotas now.`,
            );
            router.refresh();
            if (refreshTimerRef.current !== null) {
              window.clearTimeout(refreshTimerRef.current);
            }
            refreshTimerRef.current = window.setTimeout(() => {
              router.refresh();
              refreshTimerRef.current = null;
            }, 1500);
          }}
        />
      )}
    </div>
  );
}
