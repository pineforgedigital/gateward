"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertBanner, Badge, buttonStyles, Card } from "@/components/ui";
import {
  PLAN_CATALOG,
  PLAN_TIERS,
  type PlanTier,
} from "@/lib/entitlements/plans";

interface PricingSectionProps {
  isAuthenticated: boolean;
}

const TIER_SUMMARIES: Readonly<Record<PlanTier, string>> = {
  free: "Full browser-side encryption for individuals and occasional client handoffs.",
  pro: "Unlimited File Requests & Client Rooms, Sign-Off Receipts, Redaction, Custom Branding & API.",
  team: "Team Approval, Audit Log exports, Custom Storage, Custom Domains & 3 team seats.",
};

function formatPlanSize(bytes: number): string {
  const gb = 1024 * 1024 * 1024;
  if (bytes >= gb) {
    return `${Math.round(bytes / gb)} GB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatTtlLimit(seconds: number): string {
  const days = Math.round(seconds / 86_400);
  if (days >= 2) return `Up to ${days} days`;
  const hours = Math.round(seconds / 3600);
  return `Up to ${hours} hours`;
}

export function PricingSection({ isAuthenticated }: PricingSectionProps) {
  const [annual, setAnnual] = useState(false);

  const freePlan = PLAN_CATALOG.free;
  const proPlan = PLAN_CATALOG.pro;
  const teamPlan = PLAN_CATALOG.team;

  const comparisonRows: readonly {
    feature: string;
    free: string;
    pro: string;
    team: string;
  }[] = [
    {
      feature: "Browser-Side Encryption",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Delete after viewing & Passcode Lock",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Passkey Unlock & 6-Digit Email Verification",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Privacy Curtain & Watermarked Previews",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Max File & Payload Size",
      free: formatPlanSize(freePlan.maxTransferSizeBytes),
      pro: formatPlanSize(proPlan.maxTransferSizeBytes),
      team: formatPlanSize(teamPlan.maxTransferSizeBytes),
    },
    {
      feature: "Max Link & Room Retention",
      free: formatTtlLimit(freePlan.maxTtlSeconds),
      pro: formatTtlLimit(proPlan.maxTtlSeconds),
      team: formatTtlLimit(teamPlan.maxTtlSeconds),
    },
    {
      feature: "Active File Requests (/u/[id])",
      free: `${freePlan.maxActiveDropboxes} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Active Client Rooms (/r/[id])",
      free: `${freePlan.maxActiveRooms} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Active Outbound Links",
      free: `${freePlan.maxActiveTransfers} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Sign-Off Receipts",
      free: "—",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "In-Browser Document Redaction",
      free: "—",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Custom Branding",
      free: "Gateward default",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Webhooks & Developer API",
      free: "—",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Team Approval (Multi-Member Unlock)",
      free: "—",
      pro: "—",
      team: "Included",
    },
    {
      feature: "Audit Log & Compliance Pack Exports",
      free: "—",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Custom Storage & Custom Domains",
      free: "—",
      pro: "—",
      team: "Included",
    },
    {
      feature: "Team Seats",
      free: `${freePlan.teamSeatAllowance} seat`,
      pro: `${proPlan.teamSeatAllowance} seat`,
      team: `${teamPlan.teamSeatAllowance} seats (+$${teamPlan.extraSeatMonthlyPriceUsd ?? 9}/extra seat)`,
    },
  ];

  return (
    <div className="space-y-8">
      <Card padding="lg" className="sm:p-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <Badge variant="accent" size="sm" dot>
              Transparent Pricing
            </Badge>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
              Pay for scale and team controls — never for encryption.
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg-secondary">
              Every Gateward plan locks your files and messages strictly inside
              your browser before upload. Paid plans unlock larger files, longer
              retention, custom branding, Sign-Off Receipts, and team governance.
            </p>
          </div>

          <div
            role="group"
            aria-label="Billing interval"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle p-1"
          >
            <button
              type="button"
              onClick={() => setAnnual(false)}
              className={`cursor-pointer rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                !annual
                  ? "bg-elevated text-fg shadow-xs ring-1 ring-border-strong"
                  : "text-muted hover:text-fg"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setAnnual(true)}
              className={`cursor-pointer rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                annual
                  ? "bg-accent/15 text-accent ring-1 ring-accent/30"
                  : "text-muted hover:text-fg"
              }`}
            >
              Yearly (Save on Pro)
            </button>
          </div>
        </div>

        <div className="mt-8 grid gap-5 lg:grid-cols-3">
          {PLAN_TIERS.map((tier) => {
            const plan = PLAN_CATALOG[tier];
            const price = annual
              ? plan.annualMonthlyPriceUsd
              : plan.monthlyPriceUsd;
            const highlighted = tier === "pro";

            const bullets: string[] =
              tier === "free"
                ? [
                    `${formatPlanSize(plan.maxTransferSizeBytes)} max file size`,
                    `${formatTtlLimit(plan.maxTtlSeconds)} retention`,
                    `${plan.maxActiveDropboxes} active File Requests & ${plan.maxActiveRooms} active Client Rooms`,
                    `${plan.maxActiveTransfers} active outbound links`,
                    "Browser encryption, Delete after viewing & passcode lock",
                  ]
                : tier === "pro"
                  ? [
                      `${formatPlanSize(plan.maxTransferSizeBytes)} max file size`,
                      `${formatTtlLimit(plan.maxTtlSeconds)} retention`,
                      "Unlimited File Requests & Client Rooms",
                      "Sign-Off Receipts & in-browser Redaction",
                      "Custom Branding, Webhooks & Developer API",
                    ]
                  : [
                      `${formatPlanSize(plan.maxTransferSizeBytes)} max file size`,
                      `${formatTtlLimit(plan.maxTtlSeconds)} retention`,
                      `${plan.teamSeatAllowance} seats included (+$${plan.extraSeatMonthlyPriceUsd ?? 9}/extra seat)`,
                      "Team Approval & Audit Log exports",
                      "Custom Storage & Custom Domains",
                    ];

            return (
              <Card
                key={tier}
                variant={highlighted ? "accent" : "subtle"}
                padding="md"
                className="flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold text-fg">
                      {plan.displayName}
                    </h2>
                    {highlighted && (
                      <Badge variant="accent" size="sm">
                        Recommended
                      </Badge>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                    {TIER_SUMMARIES[tier]}
                  </p>

                  <div className="mt-5 border-y border-border py-4">
                    <div className="flex items-baseline gap-1.5">
                      <span className="font-mono text-3xl font-semibold text-fg">
                        ${price}
                      </span>
                      <span className="text-xs text-muted">
                        /mo
                        {tier === "team"
                          ? ` for ${plan.teamSeatAllowance} seats`
                          : ""}
                      </span>
                    </div>
                    {tier === "pro" && (
                      <p className="mt-1 text-xs text-muted">
                        {annual
                          ? "Billed yearly ($12/mo billed monthly)"
                          : "or $10/mo billed yearly"}
                      </p>
                    )}
                    {tier === "team" && (
                      <p className="mt-1 text-xs text-muted">
                        + ${plan.extraSeatMonthlyPriceUsd ?? 9}/extra seat per
                        month
                      </p>
                    )}
                  </div>

                  <ul className="mt-5 space-y-2 text-xs text-fg-secondary">
                    {bullets.map((bullet) => (
                      <li key={bullet}>• {bullet}</li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 space-y-2">
                  <Link
                    href={isAuthenticated ? "/app/billing" : "/signup"}
                    className={buttonStyles({
                      variant: highlighted ? "primary" : "secondary",
                      size: "md",
                      fullWidth: true,
                    })}
                  >
                    {isAuthenticated
                      ? "Manage Plan in App"
                      : tier === "free"
                        ? "Create Free Account"
                        : `Start with ${plan.displayName}`}
                  </Link>
                  {tier === "team" && (
                    <p className="text-center text-[11px] text-muted">
                      Includes B2B{" "}
                      <Link
                        href="/legal/dpa"
                        className="text-accent underline hover:text-accent-hover"
                      >
                        Data Processing Addendum (DPA)
                      </Link>
                      .
                    </p>
                  )}
                </div>
              </Card>
            );
          })}
        </div>

        <p className="mt-6 border-t border-border pt-4 text-xs leading-relaxed text-muted">
          Paid subscriptions automatically renew until canceled in Account Billing Settings and are non-refundable once billed, except as described in our{" "}
          <Link
            href="/legal/refunds"
            className="text-accent underline hover:text-accent-hover"
          >
            Refund &amp; Cancellation Policy
          </Link>
          . All plans are governed by our{" "}
          <Link
            href="/legal/terms"
            className="text-accent underline hover:text-accent-hover"
          >
            Terms of Service
          </Link>
          ; B2B organizations are also covered by our{" "}
          <Link
            href="/legal/dpa"
            className="text-accent underline hover:text-accent-hover"
          >
            Data Processing Addendum
          </Link>
          .
        </p>
      </Card>

      <AlertBanner
        variant="success"
        title="Security Guarantee: Core Privacy Is Never Paywalled"
      >
        Browser-side encryption, Passkey unlock, passcode protection, 6-digit
        email verification, Delete after viewing, and Client Rooms are included
        on every Free account. Paid plans only scale file size, retention length,
        Sign-Off Receipts, branding, and team governance.
      </AlertBanner>

      <Card padding="lg">
        <h2 className="text-lg font-semibold text-fg">
          Plan &amp; Feature Comparison
        </h2>
        <div className="mt-4 overflow-x-auto rounded-md border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-xs font-medium text-muted">
                <th className="px-4 py-3 font-medium">Capability</th>
                <th className="px-4 py-3 font-medium">Free</th>
                <th className="px-4 py-3 font-medium">Pro</th>
                <th className="px-4 py-3 font-medium">Team</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {comparisonRows.map((row) => (
                <tr key={row.feature} className="hover:bg-elevated/50">
                  <td className="px-4 py-3 font-medium text-fg">
                    {row.feature}
                  </td>
                  <td className="px-4 py-3 text-muted">{row.free}</td>
                  <td className="px-4 py-3 text-fg-secondary">{row.pro}</td>
                  <td className="px-4 py-3 font-medium text-accent">
                    {row.team}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
