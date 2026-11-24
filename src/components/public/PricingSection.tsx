"use client";

import Link from "next/link";
import { useState } from "react";
import { PLAN_CATALOG, PLAN_TIERS, type PlanTier } from "@/lib/entitlements/plans";
import { formatBytes } from "@/lib/transfers/format";

interface PricingSectionProps {
  isAuthenticated: boolean;
}

const TIER_SUMMARIES: Readonly<Record<PlanTier, string>> = {
  free: "Full zero-knowledge protection for individuals & occasional sensitive handoffs.",
  pro: "Unlimited transfers, B2B branded portals, 7-day retention & compliance exports.",
  team: "Organization-wide scale with 10 GiB payloads & 10-seat team allowances.",
};

const COMPARISON_ROWS: readonly {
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
    feature: "Passkeys, 2FA PINs & Split-Key Email",
    free: "Included",
    pro: "Included",
    team: "Included",
  },
  {
    feature: "In-Browser SHA-256 Audit Chain Verifier",
    free: "Included",
    pro: "Included",
    team: "Included",
  },
  {
    feature: "Zero-Disk RAM File Previews",
    free: "Included",
    pro: "Included",
    team: "Included",
  },
  {
    feature: "Max Payload Size",
    free: "100 MiB",
    pro: "5 GiB",
    team: "10 GiB",
  },
  {
    feature: "Active Outbound Transfers",
    free: "5 concurrent",
    pro: "Unlimited",
    team: "Unlimited",
  },
  {
    feature: "Standard Non-Burn TTL",
    free: "Up to 24 hours",
    pro: "Up to 7 days",
    team: "Up to 7 days",
  },
  {
    feature: "Active Inbound Dropboxes (/u/[id])",
    free: "1 active",
    pro: "Unlimited",
    team: "Unlimited",
  },
  {
    feature: "Verified X25519 Contacts",
    free: "Up to 3",
    pro: "Unlimited",
    team: "Unlimited",
  },
  {
    feature: "Multi-File Encrypted Bundle Cap",
    free: "Up to 5 files",
    pro: "Up to 50 files",
    team: "Up to 50 files",
  },
  {
    feature: "Custom B2B Portal Branding",
    free: "Gateward default",
    pro: "Included",
    team: "Included",
  },
  {
    feature: "Audit Log CSV / JSON Compliance Export",
    free: "—",
    pro: "Included",
    team: "Included",
  },
  {
    feature: "Team Seat Allowance",
    free: "1 seat",
    pro: "1 seat",
    team: "10 seats",
  },
];

export function PricingSection({ isAuthenticated }: PricingSectionProps) {
  const [annual, setAnnual] = useState(true);

  return (
    <div className="space-y-10">
      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Transparent SaaS Pricing
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
              Pay for scale &amp; compliance—never for encryption.
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400">
              Every Gateward tier uses the exact same browser-native Web Crypto
              AES-256-GCM chunks, X25519 key wrapping, and SHA-256 chained audit
              verification.
            </p>
          </div>

          <div
            role="group"
            aria-label="Billing interval"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas p-1"
          >
            <button
              type="button"
              onClick={() => setAnnual(false)}
              className={`rounded px-3 py-1.5 font-mono text-xs transition-colors ${
                !annual
                  ? "bg-elevated text-zinc-50"
                  : "text-muted hover:text-zinc-200"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setAnnual(true)}
              className={`rounded px-3 py-1.5 font-mono text-xs transition-colors ${
                annual
                  ? "bg-accent/15 text-accent"
                  : "text-muted hover:text-zinc-200"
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
              <div
                key={tier}
                className={`flex flex-col justify-between rounded-lg border p-6 ${
                  highlighted
                    ? "border-accent/60 bg-canvas"
                    : "border-border bg-canvas"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold text-zinc-50">
                      {plan.displayName}
                    </h2>
                    {highlighted && (
                      <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-accent uppercase">
                        Recommended
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {TIER_SUMMARIES[tier]}
                  </p>

                  <div className="mt-5 flex items-baseline gap-1.5 border-y border-border py-4">
                    <span className="font-mono text-3xl font-semibold text-zinc-50">
                      ${price}
                    </span>
                    <span className="font-mono text-xs text-muted">
                      / month
                    </span>
                  </div>

                  <ul className="mt-5 space-y-2 text-xs text-zinc-300">
                    <li>
                      • Up to {formatBytes(plan.maxTransferSizeBytes)} per transfer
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
                      {plan.maxVerifiedContacts === null
                        ? "Unlimited verified contacts"
                        : `Up to ${plan.maxVerifiedContacts} verified contacts`}
                    </li>
                    <li>
                      • Up to {plan.maxFilesPerBundle} files per encrypted bundle
                    </li>
                    <li>
                      •{" "}
                      {plan.customBranding
                        ? "Custom B2B portal branding & CSV/JSON export"
                        : "All core zero-knowledge security included"}
                    </li>
                  </ul>
                </div>

                <Link
                  href={isAuthenticated ? "/app/billing" : "/signup"}
                  className={`mt-6 inline-flex w-full items-center justify-center rounded-md px-4 py-2.5 text-xs font-semibold transition-colors ${
                    highlighted
                      ? "bg-accent text-zinc-950 hover:bg-emerald-400"
                      : "border border-border bg-elevated text-zinc-100 hover:border-accent/60 hover:text-accent"
                  }`}
                >
                  {isAuthenticated
                    ? "Manage Plan in App"
                    : tier === "free"
                      ? "Create Free Account"
                      : `Start with ${plan.displayName}`}
                </Link>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-lg border border-accent/30 bg-accent/10 p-6 sm:p-8">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Security Guarantee
        </p>
        <h2 className="mt-1 text-lg font-semibold text-zinc-50">
          Core Zero-Knowledge Security Is Never Paywalled
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-zinc-300">
          Passkeys (WebAuthn), 2FA PIN auto-burn protection, Split-Key Email OTP
          release, Burn After Viewing, KEK-encrypted private labels, and
          in-browser SHA-256 audit chain verification are enabled on every Free
          account. Paid plans only meter operational scale, retention length,
          white-label branding, and team capacity.
        </p>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-zinc-50">
          Feature &amp; Security Comparison
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-canvas font-mono text-[11px] text-muted uppercase">
                <th className="px-4 py-3">Capability</th>
                <th className="px-4 py-3">Free</th>
                <th className="px-4 py-3">Pro</th>
                <th className="px-4 py-3">Team</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.feature} className="hover:bg-elevated/40">
                  <td className="px-4 py-3 font-medium text-zinc-200">
                    {row.feature}
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-400">
                    {row.free}
                  </td>
                  <td className="px-4 py-3 font-mono text-zinc-200">
                    {row.pro}
                  </td>
                  <td className="px-4 py-3 font-mono text-accent">
                    {row.team}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
