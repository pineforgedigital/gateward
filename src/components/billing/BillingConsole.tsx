"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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

  return (
    <div className="rounded-md border border-border bg-canvas p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] text-muted uppercase">
          {label}
        </span>
        <span className="font-mono text-xs text-zinc-100">
          {current} / {formatLimitCount(limit)}
          {unitSuffix ? ` ${unitSuffix}` : ""}
        </span>
      </div>
      <progress
        value={displayValue}
        max={progressMax}
        aria-label={`${label}: ${current} of ${formatLimitCount(limit)}`}
        className="gw-progress mt-2.5 block"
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
      <section className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Subscription &amp; Quotas
            </p>
            <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
              Billing &amp; Plan Entitlements
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Core zero-knowledge cryptography (AES-256-GCM, Burn After Viewing,
              Passkeys, 2FA PINs, Split-Key Email, and SHA-256 chain
              verification) is never paywalled on any tier.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded border border-accent/40 bg-accent/10 px-3 py-1 font-mono text-xs font-semibold text-accent uppercase">
              Current Plan: {limits.displayName}
            </span>
            <Link
              href="/pricing"
              className="rounded border border-border bg-elevated px-3 py-1 text-xs font-medium text-zinc-200 hover:border-accent/60 hover:text-accent"
            >
              Public Pricing
            </Link>
          </div>
        </div>

        <dl className="mt-5 grid gap-4 sm:grid-cols-4">
          <div className="rounded-md border border-border bg-canvas p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Max Transfer Size
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-zinc-100">
              {formatBytes(limits.maxTransferSizeBytes)}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Max Standard TTL
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-zinc-100">
              {limits.maxTtlSeconds >= 604_800 ? "7 days" : "24 hours"}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Custom Branding
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-zinc-100">
              {limits.customBranding ? "Enabled" : "Pro / Team"}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Active Storage
            </dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-accent">
              {formatBytes(usage.activeStorageBytes)}
            </dd>
          </div>
        </dl>

        <div className="mt-6 space-y-3">
          <h2 className="font-mono text-xs tracking-wider text-muted uppercase">
            Live Workspace Quota Usage
          </h2>
          <div className="grid gap-3 md:grid-cols-3">
            <MeterCard
              label="Active Transfers"
              current={usage.activeTransfers}
              limit={limits.maxActiveTransfers}
            />
            <MeterCard
              label="Active Dropboxes"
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
      </section>

      {devSimulatorEnabled && (
        <section className="rounded-lg border border-accent/40 bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs tracking-widest text-accent uppercase">
                Local Billing Simulator (Dev / E2E Only)
              </p>
              <h2 className="mt-1 text-base font-semibold text-zinc-50">
                Switch Plan Tier Instantly
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Simulate Free, Pro, and Team upgrades locally without Stripe
                keys. Automatically disabled in production unless explicitly
                opted in.
              </p>
            </div>
          </div>

          {errorMessage && (
            <p
              role="alert"
              className="mt-4 rounded border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
            >
              {errorMessage}
            </p>
          )}
          {statusMessage && (
            <p
              role="status"
              className="mt-4 rounded border border-accent/40 bg-accent/10 p-3 text-xs text-emerald-200"
            >
              {statusMessage}
            </p>
          )}

          <div className="mt-5 grid gap-4 md:grid-cols-3">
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
                      <span className="font-mono text-sm font-semibold text-zinc-100">
                        {info.displayName}
                      </span>
                      <span className="font-mono text-xs text-accent">
                        ${info.monthlyPriceUsd}/mo
                      </span>
                    </div>
                    <ul className="mt-3 space-y-1 text-xs text-zinc-400">
                      <li>Max payload: {formatBytes(info.maxTransferSizeBytes)}</li>
                      <li>
                        Active transfers:{" "}
                        {formatLimitCount(info.maxActiveTransfers)}
                      </li>
                      <li>
                        Active dropboxes:{" "}
                        {formatLimitCount(info.maxActiveDropboxes)}
                      </li>
                      <li>
                        Bundle cap: {info.maxFilesPerBundle} files · Seats:{" "}
                        {info.teamSeatAllowance}
                      </li>
                      <li>
                        Branding &amp; Audit Export:{" "}
                        {info.customBranding ? "Included" : "—"}
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={isCurrent || switchingTier !== null}
                    onClick={() => handleDevSwitch(tier)}
                    className={`mt-4 w-full rounded px-3 py-2 text-xs font-semibold transition-colors ${
                      isCurrent
                        ? "border border-accent/40 bg-surface text-accent"
                        : "bg-accent text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                    }`}
                  >
                    {isCurrent
                      ? "Active Tier"
                      : isPending
                        ? "Switching..."
                        : `Switch to ${info.displayName}`}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!devSimulatorEnabled && billingProviderName === "stripe" && (
        <section className="space-y-4 rounded-lg border border-border bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs tracking-widest text-accent uppercase">
                Stripe Subscription Management
              </p>
              <h2 className="mt-1 text-base font-semibold text-zinc-50">
                Upgrade Plan or Manage Billing
              </h2>
            </div>
            {hasBillingCustomer && (
              <button
                type="button"
                disabled={stripeBusy !== null}
                onClick={() => void handleOpenPortal()}
                className="rounded border border-border bg-elevated px-3.5 py-2 text-xs font-medium text-zinc-100 hover:border-accent/60 hover:text-accent disabled:opacity-40"
              >
                {stripeBusy === "portal"
                  ? "Opening Portal..."
                  : "Manage Billing Portal"}
              </button>
            )}
          </div>

          {errorMessage && (
            <p
              role="alert"
              className="rounded border border-danger/40 bg-danger/10 p-3 text-xs text-rose-200"
            >
              {errorMessage}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            {planTier === "free" && (
              <button
                type="button"
                disabled={stripeBusy !== null}
                onClick={() => void handleStripeCheckout("pro")}
                className="rounded bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {stripeBusy === "checkout-pro"
                  ? "Redirecting..."
                  : "Upgrade to Pro ($9/mo)"}
              </button>
            )}
            {planTier !== "team" && (
              <button
                type="button"
                disabled={stripeBusy !== null}
                onClick={() => void handleStripeCheckout("team")}
                className="rounded border border-accent/50 bg-accent/15 px-4 py-2 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-40"
              >
                {stripeBusy === "checkout-team"
                  ? "Redirecting..."
                  : "Upgrade to Team ($29/mo)"}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
