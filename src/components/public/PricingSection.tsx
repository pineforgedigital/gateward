"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertBanner, Badge, buttonStyles, Card } from "@/components/ui";
import {
  PLAN_CATALOG,
  PLAN_TIERS,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { formatBytes } from "@/lib/transfers/format";

interface PricingSectionProps {
  isAuthenticated: boolean;
}

const TIER_SUMMARIES: Readonly<Record<PlanTier, string>> = {
  free: "Full zero-knowledge protection for individuals & occasional sensitive handoffs.",
  pro: "Unlimited transfers, B2B branded portals, 7-day retention & compliance exports.",
  team: "Organization governance, 10 GiB payloads, Shamir quorum, BYOS S3/R2 & custom domains.",
};

function formatTtlLimit(seconds: number): string {
  const days = Math.round(seconds / 86_400);
  if (days >= 2) return `Up to ${days} days`;
  const hours = Math.round(seconds / 3600);
  return `Up to ${hours} hours`;
}

export function PricingSection({ isAuthenticated }: PricingSectionProps) {
  const [annual, setAnnual] = useState(true);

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
      feature: "Browser AES-256-GCM 5 MiB Streaming",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Burn After Viewing & Bot-Proof Reveal",
      free: "Included (7d max)",
      pro: "Included (7d max)",
      team: "Included (7d max)",
    },
    {
      feature: "Passkey PRF, 2FA PINs & Split-Key Email OTP",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Ed25519 Receipts & SHA-256 Audit Verifier",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Zero-Disk RAM & OPFS File Previews",
      free: "Included",
      pro: "Included",
      team: "Included",
    },
    {
      feature: "Max Payload Size",
      free: formatBytes(freePlan.maxTransferSizeBytes),
      pro: formatBytes(proPlan.maxTransferSizeBytes),
      team: formatBytes(teamPlan.maxTransferSizeBytes),
    },
    {
      feature: "Active Outbound Transfers",
      free: `${freePlan.maxActiveTransfers} concurrent`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Standard Non-Burn TTL",
      free: formatTtlLimit(freePlan.maxTtlSeconds),
      pro: formatTtlLimit(proPlan.maxTtlSeconds),
      team: formatTtlLimit(teamPlan.maxTtlSeconds),
    },
    {
      feature: "Active Inbound Dropboxes (/u/[id])",
      free: `${freePlan.maxActiveDropboxes} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Active Client Exchange Rooms (/r/[id])",
      free: `${freePlan.maxActiveRooms} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Max Items per Exchange Room",
      free: `${freePlan.maxRoomItems} items`,
      pro: `${proPlan.maxRoomItems} items`,
      team: `${teamPlan.maxRoomItems} items`,
    },
    {
      feature: "Verified X25519 Contacts",
      free: `Up to ${freePlan.maxVerifiedContacts}`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Multi-File Encrypted Bundle Cap",
      free: `Up to ${freePlan.maxFilesPerBundle} files`,
      pro: `Up to ${proPlan.maxFilesPerBundle} files`,
      team: `Up to ${teamPlan.maxFilesPerBundle} files`,
    },
    {
      feature: "Custom B2B Portal Branding",
      free: freePlan.customBranding ? "Included" : "Gateward default",
      pro: proPlan.customBranding ? "Included" : "Gateward default",
      team: teamPlan.customBranding ? "Included" : "Gateward default",
    },
    {
      feature: "Audit Log CSV / JSON Compliance Export",
      free: freePlan.auditExport ? "Included" : "—",
      pro: proPlan.auditExport ? "Included" : "—",
      team: teamPlan.auditExport ? "Included" : "—",
    },
    {
      feature: "Team Seat Allowance & Org Governance",
      free: `${freePlan.teamSeatAllowance} seat`,
      pro: `${proPlan.teamSeatAllowance} seat`,
      team: `${teamPlan.teamSeatAllowance} seats`,
    },
  ];

  return (
    <div className="space-y-8">
      <Card padding="lg" className="sm:p-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <Badge variant="accent" size="sm" dot>
              Transparent SaaS Pricing
            </Badge>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
              Pay for scale &amp; compliance — never for encryption.
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg-secondary">
              Every Gateward tier uses the exact same browser-native Web Crypto
              AES-256-GCM chunks, X25519 key wrapping, Ed25519 receipts, and
              SHA-256 chained audit verification.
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
              className={`cursor-pointer rounded px-3 py-1.5 font-mono text-xs transition-colors ${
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
              className={`cursor-pointer rounded px-3 py-1.5 font-mono text-xs transition-colors ${
                annual
                  ? "bg-accent/15 text-accent ring-1 ring-accent/30"
                  : "text-muted hover:text-fg"
              }`}
            >
              Annual (Save 20%)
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

                  <div className="mt-5 flex items-baseline gap-1.5 border-y border-border py-4">
                    <span className="font-mono text-3xl font-semibold text-fg">
                      ${price}
                    </span>
                    <span className="font-mono text-xs text-muted">
                      / month
                    </span>
                  </div>

                  <ul className="mt-5 space-y-2 text-xs text-fg-secondary">
                    <li>
                      • Up to {formatBytes(plan.maxTransferSizeBytes)} per
                      transfer
                    </li>
                    <li>
                      •{" "}
                      {plan.maxActiveTransfers === null
                        ? "Unlimited active transfers"
                        : `${plan.maxActiveTransfers} active outbound transfers`}
                    </li>
                    <li>
                      •{" "}
                      {plan.maxActiveDropboxes === null
                        ? "Unlimited inbound dropboxes"
                        : `${plan.maxActiveDropboxes} active inbound dropbox`}
                    </li>
                    <li>
                      •{" "}
                      {plan.maxActiveRooms === null
                        ? `Unlimited Exchange Rooms (${plan.maxRoomItems} items/room)`
                        : `${plan.maxActiveRooms} active Exchange Room (${plan.maxRoomItems} items)`}
                    </li>
                    <li>
                      •{" "}
                      {plan.maxVerifiedContacts === null
                        ? "Unlimited verified contacts"
                        : `Up to ${plan.maxVerifiedContacts} verified contacts`}
                    </li>
                    <li>
                      • Up to {plan.maxFilesPerBundle} files per encrypted
                      bundle
                    </li>
                    <li>
                      •{" "}
                      {tier === "team"
                        ? `${plan.teamSeatAllowance} org seats, Shamir quorum, BYOS & custom domains`
                        : plan.customBranding
                          ? "Custom B2B portal branding & CSV/JSON export"
                          : "All core zero-knowledge security included"}
                    </li>
                  </ul>
                </div>

                <Link
                  href={isAuthenticated ? "/app/billing" : "/signup"}
                  className={buttonStyles({
                    variant: highlighted ? "primary" : "secondary",
                    size: "md",
                    fullWidth: true,
                    className: "mt-6",
                  })}
                >
                  {isAuthenticated
                    ? "Manage Plan in App"
                    : tier === "free"
                      ? "Create Free Account"
                      : `Start with ${plan.displayName}`}
                </Link>
              </Card>
            );
          })}
        </div>
      </Card>

      <AlertBanner
        variant="success"
        title="Security Guarantee: Core Zero-Knowledge Security Is Never Paywalled"
      >
        Passkeys (WebAuthn PRF), 2FA PIN auto-burn protection, Split-Key Email
        OTP release, Burn After Viewing, Client Exchange Rooms, KEK-encrypted
        private labels, Ed25519 receipts, and offline SHA-256 audit chain
        verification are enabled on every Free account. Paid plans only meter
        operational scale, retention length, white-label branding, and team
        governance capacity.
      </AlertBanner>

      <Card padding="lg">
        <h2 className="text-lg font-semibold text-fg">
          Feature &amp; Security Comparison
        </h2>
        <div className="mt-4 overflow-x-auto rounded-md border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-subtle font-mono text-[11px] text-muted uppercase">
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
                  <td className="px-4 py-3 font-mono text-muted">
                    {row.free}
                  </td>
                  <td className="px-4 py-3 font-mono text-fg-secondary">
                    {row.pro}
                  </td>
                  <td className="px-4 py-3 font-mono font-medium text-accent">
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
