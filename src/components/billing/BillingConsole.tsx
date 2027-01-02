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
  CardDescription,
  CardHeader,
  CardTitle,
  CheckCircleIcon,
  CreditCardIcon,
  Input,
  Modal,
  ProgressBar,
  SectionHeader,
  Select,
  UsersIcon,
} from "@/components/ui";
import type {
  LiveSubscriptionDetails,
  StripeBillingCapabilities,
} from "@/lib/billing/stripe";
import type { UserUsageSummary } from "@/lib/entitlements/enforce";
import type { UnclaimedAssignedAccessCode } from "@/lib/operator/access-codes";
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
  initialPlanOverrideExpiresAt?: string | null;
  initialUsage: UserUsageSummary;
  devSimulatorEnabled: boolean;
  billingProviderName: string;
  hasBillingCustomer?: boolean;
  stripePublishableKey?: string | null;
  initialLiveSubscription?: LiveSubscriptionDetails | null;
  occupiedOrgSeats?: number;
  billingCapabilities?: StripeBillingCapabilities;
  openBetaMode?: boolean;
  showPublicPricing?: boolean;
  showBillingIntervalToggle?: boolean;
  accessCodesEnabled?: boolean;
  earlyAccessRequestsEnabled?: boolean;
  initialAccessCode?: string;
  unclaimedTrialCodes?: readonly UnclaimedAssignedAccessCode[];
}

const EXTRA_SEAT_OPTIONS = [0, 1, 2, 3, 5, 10, 15, 25] as const;

function formatLimitCount(limit: number | null): string {
  return limit === null ? "Unlimited" : String(limit);
}

function formatUtcDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getTrialCountdownMeta(
  iso: string | null | undefined,
  nowMs: number,
): { label: string; endDate: string; urgent: boolean } | null {
  if (!iso) return null;
  const expiresMs = Date.parse(iso);
  const endDate = formatUtcDate(iso);
  if (!Number.isFinite(expiresMs) || !endDate || expiresMs <= nowMs) {
    return null;
  }
  const remainingHours = (expiresMs - nowMs) / 3_600_000;
  if (remainingHours < 24) {
    return { label: "less than 24 hours left", endDate, urgent: true };
  }
  const remainingDays = Math.ceil(remainingHours / 24);
  return {
    label: `${remainingDays} ${remainingDays === 1 ? "day" : "days"} remaining`,
    endDate,
    urgent: remainingHours <= 48,
  };
}

function formatCardBrand(brand: string): string {
  const lower = brand.toLowerCase();
  if (lower === "visa") return "Visa";
  if (lower === "mastercard") return "Mastercard";
  if (lower === "amex") return "Amex";
  if (lower === "discover") return "Discover";
  return brand.charAt(0).toUpperCase() + brand.slice(1);
}

function formatSubscriptionAmount(
  cents: number | null,
  currency: string,
  interval: "monthly" | "annual",
  fallbackMonthlyUsd: number,
): string {
  const value =
    typeof cents === "number" && Number.isFinite(cents)
      ? cents / 100
      : interval === "annual"
        ? fallbackMonthlyUsd * 12
        : fallbackMonthlyUsd;
  let formatted: string;
  try {
    formatted = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase() || "USD",
    }).format(value);
  } catch {
    formatted = `$${value.toFixed(2)}`;
  }
  return `${formatted}/${interval === "annual" ? "yr" : "mo"}`;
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
  initialPlanOverrideExpiresAt = null,
  initialUsage,
  devSimulatorEnabled,
  billingProviderName,
  hasBillingCustomer = false,
  stripePublishableKey = null,
  initialLiveSubscription = null,
  occupiedOrgSeats = 0,
  billingCapabilities = {
    proAnnualAvailable: false,
    teamAnnualAvailable: false,
    teamExtraSeatAvailable: true,
  },
  openBetaMode = false,
  showPublicPricing = false,
  showBillingIntervalToggle = false,
  accessCodesEnabled = true,
  earlyAccessRequestsEnabled = true,
  initialAccessCode = "",
  unclaimedTrialCodes = [],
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
  const [seatDraft, setSeatDraft] = useState<number>(initialExtraTeamSeats);
  const [billingInterval, setBillingInterval] = useState<"monthly" | "annual">(
    "monthly",
  );
  const [planUpdatedAt, setPlanUpdatedAt] = useState(initialPlanUpdatedAt);
  const [planOverrideExpiresAt, setPlanOverrideExpiresAt] = useState<
    string | null
  >(initialPlanOverrideExpiresAt);
  const [clientNowMs, setClientNowMs] = useState<number>(() =>
    Date.parse(initialPlanUpdatedAt),
  );
  const [usage, setUsage] = useState<UserUsageSummary>(initialUsage);
  const [liveSubscription, setLiveSubscription] =
    useState<LiveSubscriptionDetails | null>(initialLiveSubscription);
  const [switchingTier, setSwitchingTier] = useState<PlanTier | null>(null);
  const [stripeBusy, setStripeBusy] = useState<string | null>(null);
  const [manageBusy, setManageBusy] = useState<string | null>(null);
  const [activeCheckoutIntent, setActiveCheckoutIntent] =
    useState<InAppCheckoutIntent | null>(null);
  const [planChangeModal, setPlanChangeModal] = useState<{
    tier: "pro" | "team";
    interval: "monthly" | "annual";
    extraSeats: number;
  } | null>(null);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [unclaimedCodes, setUnclaimedCodes] =
    useState<readonly UnclaimedAssignedAccessCode[]>(unclaimedTrialCodes);
  const [accessCodeInput, setAccessCodeInput] = useState(
    () => initialAccessCode || unclaimedTrialCodes[0]?.code || "",
  );
  const [redeemBusy, setRedeemBusy] = useState(false);

  useEffect(() => {
    if (
      !openBetaMode &&
      stripePublishableKey &&
      !devSimulatorEnabled &&
      typeof document !== "undefined" &&
      document.documentElement.dataset.stripeCsp !== "1"
    ) {
      window.location.replace(window.location.href);
    }
  }, [devSimulatorEnabled, openBetaMode, stripePublishableKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setClientNowMs(Date.now());
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [planOverrideExpiresAt]);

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

  async function redeemAccessCode(rawCode: string) {
    const clean = rawCode.trim();
    if (!clean) {
      setErrorMessage("Enter a partner or beta access code first.");
      return;
    }
    setRedeemBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/billing/redeem-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: clean }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        redemption?: {
          code: string;
          granted_tier: "pro" | "team";
          effective_plan_tier: PlanTier;
          expires_at: string;
        };
      } | null;

      if (!res.ok || !payload?.ok || !payload.redemption) {
        throw new Error(payload?.error ?? "Unable to redeem access code.");
      }

      setPlanTier(payload.redemption.effective_plan_tier);
      setPlanOverrideExpiresAt(payload.redemption.expires_at);
      setUnclaimedCodes((prev) =>
        prev.filter((item) => item.code !== payload.redemption!.code),
      );
      setAccessCodeInput("");
      setStatusMessage(
        `Access code ${payload.redemption.code} activated ${getPlanLimits(payload.redemption.granted_tier).displayName} entitlements.`,
      );
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to redeem access code.",
      );
    } finally {
      setRedeemBusy(false);
    }
  }

  async function handleRedeemAccessCode(e: React.FormEvent) {
    e.preventDefault();
    await redeemAccessCode(accessCodeInput);
  }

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

  interface BillingMutationResponse {
    error?: string;
    plan_tier?: PlanTier;
    extra_team_seats?: number;
    plan_updated_at?: string;
    usage?: UserUsageSummary;
    live_subscription?: LiveSubscriptionDetails | null;
  }

  function applyBillingSnapshot(json: BillingMutationResponse) {
    if (json.plan_tier) {
      setPlanTier(json.plan_tier);
    }
    const resolvedExtra =
      (json.plan_tier ?? planTier) === "team"
        ? (json.extra_team_seats ?? 0)
        : 0;
    setExtraTeamSeats(resolvedExtra);
    setSelectedExtraSeats(resolvedExtra);
    setSeatDraft(resolvedExtra);
    if (json.plan_updated_at) setPlanUpdatedAt(json.plan_updated_at);
    if (json.usage) setUsage(json.usage);
    if (json.live_subscription !== undefined) {
      setLiveSubscription(json.live_subscription);
    }
  }

  async function handleSyncCheckout(
    tier: "pro" | "team",
    subscriptionId: string,
  ) {
    setErrorMessage(null);
    setStatusMessage(
      `Payment confirmed for Gateward ${tier === "pro" ? "Pro" : "Team"}. Activating your updated quotas now.`,
    );
    try {
      const res = await fetch("/api/billing/subscription/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription_id: subscriptionId }),
      });
      const json = (await res.json().catch(() => null)) as
        | BillingMutationResponse
        | null;
      if (res.ok && json) {
        applyBillingSnapshot(json);
        setStatusMessage(
          `Gateward ${tier === "pro" ? "Pro" : "Team"} is now active on your workspace.`,
        );
      }
    } catch {
      // Fallback background refresh handles eventual webhook sync.
    } finally {
      router.refresh();
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
      refreshTimerRef.current = window.setTimeout(() => {
        router.refresh();
        refreshTimerRef.current = null;
      }, 1500);
    }
  }

  async function handleManageAction(
    payload:
      | {
          action: "change_plan";
          tier: "pro" | "team";
          interval: "monthly" | "annual";
          extra_seats: number;
        }
      | { action: "update_seats"; extra_seats: number }
      | { action: "cancel" }
      | { action: "resume" },
    successText: string,
  ): Promise<boolean> {
    if (manageBusy || stripeBusy) return false;
    setManageBusy(payload.action);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/billing/subscription/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as
        | BillingMutationResponse
        | null;
      if (!res.ok || !json) {
        throw new Error(json?.error ?? "Unable to update subscription.");
      }
      applyBillingSnapshot(json);
      setStatusMessage(successText);
      router.refresh();
      return true;
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to update subscription.",
      );
      return false;
    } finally {
      setManageBusy(null);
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
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border lg:grid-cols-5">
            <div className="bg-surface p-4">
              <dt className="text-xs font-medium text-muted">
                Max transfer size
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-fg">
                {formatBytes(limits.maxTransferSizeBytes)}
              </dd>
            </div>
            <div className="bg-surface p-4">
              <dt className="text-xs font-medium text-muted">
                Max retention window
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-fg">
                {`${Math.round(limits.maxTtlSeconds / 86_400)} days`}
              </dd>
            </div>
            <div className="bg-surface p-4">
              <dt className="text-xs font-medium text-muted">
                Custom branding
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold text-fg">
                {limits.customBranding ? "Enabled" : "Pro / Team"}
              </dd>
            </div>
            <div className="bg-surface p-4">
              <dt className="text-xs font-medium text-muted">
                Team seat allowance
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-fg">
                {effectiveSeatAllowance}
                {planTier === "team" && extraTeamSeats > 0
                  ? ` (3 + ${extraTeamSeats})`
                  : ""}
              </dd>
            </div>
            <div className="col-span-2 bg-surface p-4 lg:col-span-1">
              <dt className="text-xs font-medium text-muted">
                Active storage
              </dt>
              <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-accent">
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
            <AlertBanner variant="neutral">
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

      {!devSimulatorEnabled &&
        !openBetaMode &&
        billingProviderName === "stripe" && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-accent">
                Subscription management
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <CardTitle>
                  {liveSubscription
                    ? `${limits.displayName} plan (${liveSubscription.interval === "annual" ? "Annual" : "Monthly"})`
                    : "Upgrade plan or manage billing"}
                </CardTitle>
                {liveSubscription && (
                  <Badge
                    variant={
                      liveSubscription.cancelAtPeriodEnd
                        ? "warning"
                        : liveSubscription.status === "past_due"
                          ? "danger"
                          : "success"
                    }
                    dot
                  >
                    {liveSubscription.cancelAtPeriodEnd
                      ? `Cancels ${formatUtcDate(liveSubscription.currentPeriodEnd ?? liveSubscription.cancelAt) ?? "at period end"}`
                      : liveSubscription.status === "past_due"
                        ? "Past due"
                        : "Active"}
                  </Badge>
                )}
              </div>
            </div>
            {hasBillingCustomer && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={stripeBusy === "portal"}
                disabled={stripeBusy !== null || manageBusy !== null}
                onClick={() => void handleOpenPortal()}
              >
                <CreditCardIcon className="h-3.5 w-3.5" />
                <span>
                  {stripeBusy === "portal"
                    ? "Opening Portal..."
                    : "Payment method & invoices"}
                </span>
              </Button>
            )}
          </CardHeader>

          <CardContent className="space-y-5">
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

            {liveSubscription ? (
              <>
                {liveSubscription.cancelAtPeriodEnd && (
                  <AlertBanner
                    variant="warning"
                    title="Scheduled to cancel at period end"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p>
                        Your paid features stay active through{" "}
                        <span className="font-semibold text-fg">
                          {formatUtcDate(
                            liveSubscription.currentPeriodEnd ??
                              liveSubscription.cancelAt,
                          ) ?? "the end of this billing cycle"}
                        </span>
                        . After that date, your account switches to the Free
                        plan.
                      </p>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={manageBusy === "resume"}
                        disabled={manageBusy !== null}
                        onClick={() =>
                          void handleManageAction(
                            { action: "resume" },
                            "Subscription resumed. Automatic renewal is turned back on.",
                          )
                        }
                      >
                        Resume subscription
                      </Button>
                    </div>
                  </AlertBanner>
                )}

                <dl className="grid gap-3 rounded-lg border border-border bg-canvas p-4 sm:grid-cols-3">
                  <div>
                    <dt className="text-xs font-medium text-muted">
                      Current rate
                    </dt>
                    <dd className="mt-1 font-mono text-base font-semibold text-fg">
                      {formatSubscriptionAmount(
                        liveSubscription.totalAmountCents,
                        liveSubscription.currency,
                        liveSubscription.interval,
                        planTier === "team"
                          ? PLAN_CATALOG.team.monthlyPriceUsd +
                              extraTeamSeats *
                                (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ?? 9)
                          : PLAN_CATALOG.pro.monthlyPriceUsd,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-muted">
                      {liveSubscription.cancelAtPeriodEnd
                        ? "Paid access ends"
                        : "Next billing date"}
                    </dt>
                    <dd className="mt-1 font-mono text-base font-semibold text-fg">
                      {formatUtcDate(liveSubscription.currentPeriodEnd) ?? "Pending"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-muted">
                      Payment method
                    </dt>
                    <dd className="mt-1 text-sm font-semibold text-fg">
                      {liveSubscription.paymentMethod ? (
                        <span className="font-mono">
                          {formatCardBrand(liveSubscription.paymentMethod.brand)} ····{" "}
                          {liveSubscription.paymentMethod.last4}
                          {liveSubscription.paymentMethod.expMonth &&
                          liveSubscription.paymentMethod.expYear
                            ? ` (${String(liveSubscription.paymentMethod.expMonth).padStart(2, "0")}/${String(liveSubscription.paymentMethod.expYear).slice(-2)})`
                            : ""}
                        </span>
                      ) : (
                        <span className="text-fg-secondary">
                          Managed in Stripe Portal
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                {liveSubscription.tier === "team" && (
                  <div className="space-y-4 rounded-lg border border-border bg-canvas p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <UsersIcon className="h-4 w-4 text-accent" />
                          <h3 className="text-sm font-semibold text-fg">
                            Team seats
                          </h3>
                          <Badge variant="neutral">
                            {3 + seatDraft} total ({seatDraft} extra)
                          </Badge>
                        </div>
                        <p className="text-xs text-fg-secondary">
                          3 seats included with Team ($29/mo) plus $9/mo per
                          additional seat.{" "}
                          {occupiedOrgSeats > 0
                            ? `${occupiedOrgSeats} of ${effectiveSeatAllowance} organization seats currently occupied or pending.`
                            : "Add or remove extra seats anytime with automatic Stripe proration."}
                        </p>
                      </div>
                      <p className="font-mono text-sm font-semibold tabular-nums text-fg">
                        $
                        {PLAN_CATALOG.team.monthlyPriceUsd +
                          seatDraft *
                            (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ?? 9)}
                        /mo
                      </p>
                    </div>

                    {!billingCapabilities.teamExtraSeatAvailable && seatDraft === 0 ? (
                      <AlertBanner variant="neutral">
                        Additional Team seats are temporarily unavailable for
                        self-serve changes. Contact support if you need more
                        seats added to your workspace.
                      </AlertBanner>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <div className="flex flex-wrap items-end gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-label="Remove one extra seat"
                            disabled={seatDraft <= 0 || manageBusy !== null}
                            onClick={() =>
                              setSeatDraft((prev) => Math.max(0, prev - 1))
                            }
                          >
                            -1 seat
                          </Button>
                          <div className="w-48">
                            <Select
                              id="manage-team-extra-seats"
                              label="Extra Team seats"
                              value={String(seatDraft)}
                              disabled={manageBusy !== null}
                              onChange={(e) =>
                                setSeatDraft(
                                  Number.parseInt(e.target.value, 10) || 0,
                                )
                              }
                            >
                              {Array.from(
                                new Set([...EXTRA_SEAT_OPTIONS, seatDraft]),
                              )
                                .sort((a, b) => a - b)
                                .map((count) => (
                                  <option key={count} value={String(count)}>
                                    {count === 0
                                      ? "0 extra (3 seats total)"
                                      : `+${count} extra (${3 + count} seats)`}
                                  </option>
                                ))}
                            </Select>
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-label="Add one extra seat"
                            disabled={
                              seatDraft >= 250 ||
                              !billingCapabilities.teamExtraSeatAvailable ||
                              manageBusy !== null
                            }
                            onClick={() =>
                              setSeatDraft((prev) => Math.min(250, prev + 1))
                            }
                          >
                            +1 seat
                          </Button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {seatDraft !== extraTeamSeats && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={manageBusy !== null}
                              onClick={() => setSeatDraft(extraTeamSeats)}
                            >
                              Reset
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={manageBusy === "update_seats"}
                            disabled={
                              seatDraft === extraTeamSeats ||
                              3 + seatDraft < occupiedOrgSeats ||
                              (seatDraft > 0 &&
                                !billingCapabilities.teamExtraSeatAvailable) ||
                              manageBusy !== null
                            }
                            onClick={() =>
                              void handleManageAction(
                                {
                                  action: "update_seats",
                                  extra_seats: seatDraft,
                                },
                                `Updated Team subscription to ${3 + seatDraft} total seats.`,
                              )
                            }
                          >
                            Save seat changes
                          </Button>
                        </div>
                      </div>
                    )}

                    {3 + seatDraft < occupiedOrgSeats && (
                      <AlertBanner variant="warning">
                        Your organization currently has {occupiedOrgSeats} occupied or
                        pending seats. Remove members or revoke pending invites in{" "}
                        <Link
                          href="/app/team"
                          className="font-medium underline hover:text-fg"
                        >
                          Team settings
                        </Link>{" "}
                        before lowering capacity below {occupiedOrgSeats} seats.
                      </AlertBanner>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-muted">
                    Change plan or billing interval
                  </h3>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div
                      className={`flex flex-col justify-between rounded-lg border p-4 ${
                        liveSubscription.tier === "pro"
                          ? "border-accent bg-accent-soft/25"
                          : "border-border bg-canvas"
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-base font-semibold text-fg">
                              Pro
                            </span>
                            {liveSubscription.tier === "pro" && (
                              <Badge variant="accent">Current plan</Badge>
                            )}
                          </div>
                          <span className="font-mono text-xs font-semibold text-fg">
                            $12/mo
                          </span>
                        </div>
                        <ul className="space-y-1.5 text-xs text-fg-secondary">
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>2.0 GiB max transfer size · 30-day retention</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>Unlimited active transfers, File Requests, and Rooms</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>Custom portal branding &amp; audit log exports (1 seat)</span>
                          </li>
                        </ul>
                      </div>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {liveSubscription.tier === "pro" ? (
                          liveSubscription.interval === "monthly" &&
                          billingCapabilities.proAnnualAvailable ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={manageBusy !== null}
                              onClick={() =>
                                setPlanChangeModal({
                                  tier: "pro",
                                  interval: "annual",
                                  extraSeats: 0,
                                })
                              }
                            >
                              Switch to Annual ($10/mo billed yearly)
                            </Button>
                          ) : liveSubscription.interval === "annual" ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={manageBusy !== null}
                              onClick={() =>
                                setPlanChangeModal({
                                  tier: "pro",
                                  interval: "monthly",
                                  extraSeats: 0,
                                })
                              }
                            >
                              Switch to Monthly ($12/mo)
                            </Button>
                          ) : (
                            <span className="text-xs font-medium text-muted">
                              Active on Monthly billing
                            </span>
                          )
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={manageBusy !== null}
                            onClick={() =>
                              setPlanChangeModal({
                                tier: "pro",
                                interval:
                                  liveSubscription.interval === "annual" &&
                                  billingCapabilities.proAnnualAvailable
                                    ? "annual"
                                    : "monthly",
                                extraSeats: 0,
                              })
                            }
                          >
                            Downgrade to Pro
                          </Button>
                        )}
                      </div>
                    </div>

                    <div
                      className={`flex flex-col justify-between rounded-lg border p-4 ${
                        liveSubscription.tier === "team"
                          ? "border-accent bg-accent-soft/25"
                          : "border-border bg-canvas"
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-base font-semibold text-fg">
                              Team
                            </span>
                            {liveSubscription.tier === "team" && (
                              <Badge variant="accent">Current plan</Badge>
                            )}
                          </div>
                          <span className="font-mono text-xs font-semibold text-fg">
                            $29/mo + $9/seat
                          </span>
                        </div>
                        <ul className="space-y-1.5 text-xs text-fg-secondary">
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>5.0 GiB max transfer size · 30-day retention</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>3 seats included (+$9/mo each extra seat)</span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>Organization security policies, BYOS S3/R2 &amp; priority audit exports</span>
                          </li>
                        </ul>
                      </div>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {liveSubscription.tier === "team" ? (
                          liveSubscription.interval === "monthly" &&
                          billingCapabilities.teamAnnualAvailable ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={manageBusy !== null}
                              onClick={() =>
                                setPlanChangeModal({
                                  tier: "team",
                                  interval: "annual",
                                  extraSeats: extraTeamSeats,
                                })
                              }
                            >
                              Switch to Annual
                            </Button>
                          ) : liveSubscription.interval === "annual" ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={manageBusy !== null}
                              onClick={() =>
                                setPlanChangeModal({
                                  tier: "team",
                                  interval: "monthly",
                                  extraSeats: extraTeamSeats,
                                })
                              }
                            >
                              Switch to Monthly ($29/mo base)
                            </Button>
                          ) : (
                            <span className="text-xs font-medium text-muted">
                              Active on Monthly billing
                            </span>
                          )
                        ) : (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={manageBusy !== null}
                            onClick={() =>
                              setPlanChangeModal({
                                tier: "team",
                                interval:
                                  liveSubscription.interval === "annual" &&
                                  billingCapabilities.teamAnnualAvailable
                                    ? "annual"
                                    : "monthly",
                                extraSeats: 0,
                              })
                            }
                          >
                            Upgrade to Team ($29/mo)
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {!liveSubscription.cancelAtPeriodEnd && (
                  <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-fg-secondary">
                      Need to stop automatic renewal? Cancel anytime and keep
                      full paid access until{" "}
                      {formatUtcDate(liveSubscription.currentPeriodEnd) ??
                        "the end of your billing cycle"}
                      .
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={manageBusy !== null}
                      onClick={() => setCancelModalOpen(true)}
                      className="shrink-0 text-danger-fg hover:bg-danger-soft"
                    >
                      Cancel subscription
                    </Button>
                  </div>
                )}
              </>
            ) : planTier !== "free" && !hasBillingCustomer ? (
              <AlertBanner
                variant={(() => {
                  const meta = getTrialCountdownMeta(
                    planOverrideExpiresAt,
                    clientNowMs,
                  );
                  return meta?.urgent ? "warning" : "neutral";
                })()}
                title={(() => {
                  const meta = getTrialCountdownMeta(
                    planOverrideExpiresAt,
                    clientNowMs,
                  );
                  return meta
                    ? `${limits.displayName} trial active · ${meta.label} (ends ${meta.endDate} UTC)`
                    : `Complimentary ${limits.displayName} access active`;
                })()}
              >
                {(() => {
                  const meta = getTrialCountdownMeta(
                    planOverrideExpiresAt,
                    clientNowMs,
                  );
                  return meta
                    ? `You have full ${limits.displayName} features (${effectiveSeatAllowance} ${effectiveSeatAllowance === 1 ? "seat" : "seats"}, ${formatBytes(limits.maxTransferSizeBytes)} transfers, 30-day retention, custom branding, and audit exports) at no charge. When your trial ends, your workspace returns to Free and existing active links keep running.`
                    : `You have full ${limits.displayName} features (${effectiveSeatAllowance} ${effectiveSeatAllowance === 1 ? "seat" : "seats"}, ${formatBytes(limits.maxTransferSizeBytes)} transfers, 30-day retention, custom branding, and audit exports) with no recurring charge active.`;
                })()}
              </AlertBanner>
            ) : (
              <div className="space-y-4">
                {showPublicPricing &&
                  showBillingIntervalToggle &&
                  (billingCapabilities.proAnnualAvailable ||
                    billingCapabilities.teamAnnualAvailable) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas p-4">
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-fg">
                        Billing interval
                      </p>
                      <p className="text-xs text-fg-secondary">
                        {billingInterval === "annual" &&
                        !billingCapabilities.teamAnnualAvailable
                          ? "Annual savings apply to Pro ($10/mo billed yearly); Team bills monthly."
                          : "Choose monthly flexibility or annual Pro savings."}
                      </p>
                    </div>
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
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="flex flex-col justify-between rounded-lg border border-border bg-canvas p-4">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-semibold text-fg">
                          Pro
                        </span>
                        <span className="font-mono text-xs font-semibold text-accent">
                          {showPublicPricing
                            ? billingInterval === "annual" &&
                              billingCapabilities.proAnnualAvailable
                              ? "$10/mo · billed yearly"
                              : "$12/mo"
                            : "Coming soon"}
                        </span>
                      </div>
                      <ul className="space-y-1.5 text-xs text-fg-secondary">
                        <li className="flex items-center gap-2">
                          <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>2.0 GiB max transfer size · 30-day retention</span>
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>Unlimited active transfers, File Requests, and Rooms</span>
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>Custom branding, client intake hints &amp; audit exports</span>
                        </li>
                      </ul>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      fullWidth
                      className="mt-4"
                      loading={stripeBusy === "checkout-pro"}
                      disabled={stripeBusy !== null}
                      onClick={() => void handleStripeCheckout("pro")}
                    >
                      {stripeBusy === "checkout-pro"
                        ? stripePublishableKey
                          ? "Preparing checkout..."
                          : "Redirecting..."
                        : !showPublicPricing
                          ? "Upgrade to Pro"
                          : billingInterval === "annual" &&
                              billingCapabilities.proAnnualAvailable
                            ? "Upgrade to Pro ($10/mo billed annually)"
                            : "Upgrade to Pro ($12/mo)"}
                    </Button>
                  </div>

                  <div className="flex flex-col justify-between rounded-lg border border-accent/40 bg-canvas p-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-semibold text-fg">
                          Team
                        </span>
                        <span className="font-mono text-xs font-semibold text-accent">
                          {showPublicPricing
                            ? `$${
                                PLAN_CATALOG.team.monthlyPriceUsd +
                                selectedExtraSeats *
                                  (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ??
                                    9)
                              }/mo · ${3 + selectedExtraSeats} seats`
                            : `Coming soon · ${3 + selectedExtraSeats} seats`}
                        </span>
                      </div>
                      <ul className="space-y-1.5 text-xs text-fg-secondary">
                        <li className="flex items-center gap-2">
                          <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>5.0 GiB max transfer size · 30-day retention</span>
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>
                            {showPublicPricing
                              ? "3 included seats (+$9/mo each extra seat)"
                              : "3 included seats (additional seats available)"}
                          </span>
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>Org security policies, BYOS S3/R2 &amp; priority audit exports</span>
                        </li>
                      </ul>

                      {billingCapabilities.teamExtraSeatAvailable && (
                        <Select
                          id="stripe-extra-team-seats"
                          label={
                            showPublicPricing
                              ? "Extra Team seats (+$9/mo each)"
                              : "Extra Team seats"
                          }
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
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      fullWidth
                      className="mt-4"
                      loading={stripeBusy === "checkout-team"}
                      disabled={stripeBusy !== null}
                      onClick={() => void handleStripeCheckout("team")}
                    >
                      {stripeBusy === "checkout-team"
                        ? stripePublishableKey
                          ? "Preparing checkout..."
                          : "Redirecting..."
                        : showPublicPricing
                          ? `Upgrade to Team ($${PLAN_CATALOG.team.monthlyPriceUsd + selectedExtraSeats * (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ?? 9)}/mo · ${3 + selectedExtraSeats} seats)`
                          : `Upgrade to Team (${3 + selectedExtraSeats} seats)`}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {!devSimulatorEnabled &&
        (openBetaMode || billingProviderName === "unconfigured") && (
          <Card>
            <CardHeader>
              <p className="text-xs font-medium text-accent">
                Free Open Beta
              </p>
              <CardTitle>
                Self-serve Pro &amp; Team billing is opening soon
              </CardTitle>
            </CardHeader>

            <CardContent className="space-y-5">
              {planTier !== "free" && !hasBillingCustomer ? (
                <AlertBanner
                  variant={(() => {
                    const meta = getTrialCountdownMeta(
                      planOverrideExpiresAt,
                      clientNowMs,
                    );
                    return meta?.urgent ? "warning" : "info";
                  })()}
                  title={(() => {
                    const meta = getTrialCountdownMeta(
                      planOverrideExpiresAt,
                      clientNowMs,
                    );
                    return meta
                      ? `${limits.displayName} trial active · ${meta.label} (ends ${meta.endDate} UTC)`
                      : `Complimentary ${limits.displayName} access active`;
                  })()}
                >
                  {(() => {
                    const meta = getTrialCountdownMeta(
                      planOverrideExpiresAt,
                      clientNowMs,
                    );
                    return meta
                      ? `You have full ${limits.displayName} features (${effectiveSeatAllowance} ${effectiveSeatAllowance === 1 ? "seat" : "seats"}, ${formatBytes(limits.maxTransferSizeBytes)} transfers, 30-day retention, custom branding, and audit exports) at no charge. When your trial ends, your workspace returns to Free and existing active links keep running.`
                      : `You have full ${limits.displayName} features (${effectiveSeatAllowance} ${effectiveSeatAllowance === 1 ? "seat" : "seats"}, ${formatBytes(limits.maxTransferSizeBytes)} transfers, 30-day retention, custom branding, and audit exports) with no recurring charge active.`;
                  })()}
                </AlertBanner>
              ) : (
                <>
                  <AlertBanner variant="neutral">
                    Your Free account includes full browser-side AES-256-GCM
                    encryption, File Requests, Client Rooms, passkeys, and signed
                    deletion receipts with no credit card required.
                  </AlertBanner>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="flex flex-col justify-between rounded-lg border border-border bg-canvas p-4">
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-base font-semibold text-fg">
                              Pro
                            </span>
                            <Badge variant="neutral" size="sm">
                              Coming soon
                            </Badge>
                          </div>
                          {showPublicPricing && (
                            <span className="font-mono text-xs font-semibold text-fg">
                              $12/mo
                            </span>
                          )}
                        </div>
                        <ul className="space-y-1.5 text-xs text-fg-secondary">
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>
                              2.0 GiB max transfer size · 30-day retention
                            </span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>
                              Unlimited active transfers, File Requests &amp;
                              Rooms
                            </span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>
                              Custom branding, redaction &amp; audit exports
                            </span>
                          </li>
                        </ul>
                      </div>
                    </div>

                    <div className="flex flex-col justify-between rounded-lg border border-border bg-canvas p-4">
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-base font-semibold text-fg">
                              Team
                            </span>
                            <Badge variant="neutral" size="sm">
                              Coming soon
                            </Badge>
                          </div>
                          {showPublicPricing && (
                            <span className="font-mono text-xs font-semibold text-fg">
                              $29/mo · 3 seats
                            </span>
                          )}
                        </div>
                        <ul className="space-y-1.5 text-xs text-fg-secondary">
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>
                              5.0 GiB max transfer size · 30-day retention
                            </span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>
                              {showPublicPricing
                                ? "3 included seats (+$9/mo each extra seat)"
                                : "3 included seats (additional seats available)"}
                            </span>
                          </li>
                          <li className="flex items-center gap-2">
                            <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span>
                              Organization rules, BYOS S3/R2 &amp; priority
                              audit exports
                            </span>
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {earlyAccessRequestsEnabled && (
                      <Link
                        href="/contact?plan=pro"
                        className={buttonStyles({ variant: "primary", size: "sm" })}
                      >
                        Request Early Beta Access
                      </Link>
                    )}
                    <a
                      href="mailto:contact@gateward.dev?subject=Gateward%20Early%20Access%20Request"
                      className={buttonStyles({
                        variant: earlyAccessRequestsEnabled ? "secondary" : "primary",
                        size: "sm",
                      })}
                    >
                      Email contact@gateward.dev
                    </a>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}

      {accessCodesEnabled && unclaimedCodes.length > 0 && (
        <Card className="border-accent/30 bg-accent-soft/30">
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-medium text-accent">
                Welcome trial gift
              </p>
              <CardTitle>Your free trial code is ready</CardTitle>
              <CardDescription>
                Redeem your single-use code below. It is locked exclusively to
                your Gateward account.
              </CardDescription>
            </div>
            <Badge variant="accent" size="sm">
              {unclaimedCodes[0]!.duration_days} days{" "}
              {unclaimedCodes[0]!.plan_tier === "team" ? "Team" : "Pro"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            {unclaimedCodes.map((trial) => {
              const expiryLabel = formatUtcDate(trial.expires_at);
              return (
                <div
                  key={trial.id}
                  className="flex flex-col gap-3 rounded-lg border border-accent/25 bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded border border-border bg-canvas px-2.5 py-1 font-mono text-sm font-semibold text-fg">
                        {trial.code}
                      </code>
                      <span className="text-xs font-medium text-fg">
                        {trial.duration_days} days of{" "}
                        {trial.plan_tier === "team" ? "Team" : "Pro"} free
                      </span>
                    </div>
                    {expiryLabel && (
                      <p className="text-xs text-muted">
                        Claim by {expiryLabel} (UTC)
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={redeemBusy}
                    onClick={() => void redeemAccessCode(trial.code)}
                  >
                    Redeem now
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {accessCodesEnabled && (
        <Card>
          <CardHeader>
            <CardTitle>Partner or trial access code</CardTitle>
            <CardDescription>
              Have a beta partner or firm pilot code? Enter it below to unlock
              Pro or Team entitlements on this account.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void handleRedeemAccessCode(e)}
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="min-w-0 flex-1">
                <Input
                  label="Access code"
                  type="text"
                  maxLength={32}
                  value={accessCodeInput}
                  onChange={(e) => setAccessCodeInput(e.target.value)}
                  placeholder="TAXSEASON-2027"
                />
              </div>
              <Button
                type="submit"
                variant="secondary"
                size="md"
                loading={redeemBusy}
                disabled={!accessCodeInput.trim()}
                className="w-full sm:w-auto"
              >
                Redeem code
              </Button>
            </form>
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
          onSuccess={(tier, subscriptionId) => {
            setActiveCheckoutIntent(null);
            void handleSyncCheckout(tier, subscriptionId);
          }}
        />
      )}

      {planChangeModal && liveSubscription && (
        <Modal
          isOpen={planChangeModal !== null}
          onClose={() => {
            if (!manageBusy) setPlanChangeModal(null);
          }}
          preventClose={manageBusy !== null}
          eyebrow="Confirm subscription change"
          title={
            planChangeModal.tier === liveSubscription.tier
              ? `Switch ${PLAN_CATALOG[planChangeModal.tier].displayName} billing interval`
              : planChangeModal.tier === "team"
                ? "Upgrade to Gateward Team"
                : "Downgrade to Gateward Pro"
          }
          description="Changes take effect immediately on your existing Stripe payment method."
          size="md"
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-canvas p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-fg-secondary">
                <span>Current plan</span>
                <span className="font-semibold text-fg">
                  {PLAN_CATALOG[liveSubscription.tier ?? planTier].displayName} (
                  {liveSubscription.interval === "annual" ? "Annual" : "Monthly"})
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-fg-secondary">
                <span>New plan</span>
                <span className="font-semibold text-accent">
                  {PLAN_CATALOG[planChangeModal.tier].displayName} (
                  {planChangeModal.interval === "annual" ? "Annual" : "Monthly"})
                </span>
              </div>
              {planChangeModal.tier === "team" && (
                <div className="flex items-center justify-between text-xs text-fg-secondary">
                  <span>Seat capacity</span>
                  <span className="font-mono font-semibold text-fg">
                    {3 + planChangeModal.extraSeats} seats
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-border pt-2 text-xs">
                <span className="font-semibold text-fg">New recurring rate</span>
                <span className="font-mono font-semibold text-fg">
                  {planChangeModal.tier === "pro"
                    ? planChangeModal.interval === "annual"
                      ? "$120.00/yr ($10/mo)"
                      : "$12.00/mo"
                    : `$${(
                        PLAN_CATALOG.team.monthlyPriceUsd +
                        planChangeModal.extraSeats *
                          (PLAN_CATALOG.team.extraSeatMonthlyPriceUsd ?? 9)
                      ).toFixed(2)}/mo`}
                </span>
              </div>
            </div>

            {planChangeModal.tier === "team" &&
              billingCapabilities.teamExtraSeatAvailable && (
                <Select
                  id="modal-team-extra-seats"
                  label="Extra Team seats (+$9/mo each)"
                  value={String(planChangeModal.extraSeats)}
                  disabled={manageBusy !== null}
                  onChange={(e) =>
                    setPlanChangeModal({
                      ...planChangeModal,
                      extraSeats: Number.parseInt(e.target.value, 10) || 0,
                    })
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
              )}

            {planChangeModal.tier === "pro" &&
              liveSubscription.tier === "team" && (
                <AlertBanner variant="neutral">
                  Downgrading to Pro reduces your max file size to 2.0 GiB and
                  your organization seat limit to 1 seat.
                </AlertBanner>
              )}

            {occupiedOrgSeats >
              getEffectiveOrgSeatAllowance(
                planChangeModal.tier,
                planChangeModal.tier === "team" ? planChangeModal.extraSeats : 0,
              ) && (
              <AlertBanner variant="danger">
                You currently have {occupiedOrgSeats} occupied or pending
                organization seats. Remove members or keep at least{" "}
                {occupiedOrgSeats} seats before applying this change.
              </AlertBanner>
            )}

            <p className="text-xs leading-relaxed text-fg-secondary">
              Stripe automatically prorates unused time from your current billing
              cycle so you are only charged or credited the difference.
            </p>

            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={manageBusy !== null}
                onClick={() => setPlanChangeModal(null)}
              >
                Keep current plan
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={manageBusy === "change_plan"}
                disabled={
                  manageBusy !== null ||
                  occupiedOrgSeats >
                    getEffectiveOrgSeatAllowance(
                      planChangeModal.tier,
                      planChangeModal.tier === "team"
                        ? planChangeModal.extraSeats
                        : 0,
                    )
                }
                onClick={() => {
                  const target = planChangeModal;
                  void handleManageAction(
                    {
                      action: "change_plan",
                      tier: target.tier,
                      interval: target.interval,
                      extra_seats:
                        target.tier === "team" ? target.extraSeats : 0,
                    },
                    `Updated subscription to Gateward ${PLAN_CATALOG[target.tier].displayName} (${target.interval}).`,
                  ).then((ok) => {
                    if (ok) {
                      setPlanChangeModal(null);
                    }
                  });
                }}
              >
                Confirm change
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {cancelModalOpen && liveSubscription && (
        <Modal
          isOpen={cancelModalOpen}
          onClose={() => {
            if (!manageBusy) setCancelModalOpen(false);
          }}
          preventClose={manageBusy !== null}
          eyebrow="Subscription cancellation"
          title={`Cancel ${limits.displayName} subscription`}
          description="You will keep full paid workspace access through the end of your current billing period."
          size="md"
        >
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-canvas p-4 space-y-2 text-xs text-fg-secondary">
              <p className="font-semibold text-fg">What happens when you cancel:</p>
              <ul className="space-y-1.5">
                <li>
                  Your {limits.displayName} plan stays active until{" "}
                  <span className="font-semibold text-fg">
                    {formatUtcDate(liveSubscription.currentPeriodEnd) ??
                      "the end of your billing period"}
                  </span>
                  .
                </li>
                <li>
                  No further charges will be billed, and you can resume anytime
                  before that date.
                </li>
                <li>
                  After your period ends, your account moves to Free while
                  existing encrypted transfers stay untouched until they expire.
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={manageBusy !== null}
                onClick={() => setCancelModalOpen(false)}
              >
                Keep subscription
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={manageBusy === "cancel"}
                disabled={manageBusy !== null}
                onClick={() => {
                  void handleManageAction(
                    { action: "cancel" },
                    `Subscription scheduled to cancel on ${formatUtcDate(liveSubscription.currentPeriodEnd) ?? "your billing period end"}.`,
                  ).then((ok) => {
                    if (ok) {
                      setCancelModalOpen(false);
                    }
                  });
                }}
              >
                Cancel at period end
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
