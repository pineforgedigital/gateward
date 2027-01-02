"use client";

import Link from "next/link";
import { useState } from "react";
import {
  MarketingBreadcrumbs,
  MarketingCtaBand,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  AlertBanner,
  Badge,
  buttonStyles,
  Card,
  CheckIcon,
  ChevronRightIcon,
} from "@/components/ui";
import {
  PLAN_CATALOG,
  PLAN_TIERS,
  type PlanTier,
} from "@/lib/entitlements/plans";

interface PricingSectionProps {
  isAuthenticated: boolean;
  openBetaMode?: boolean;
  showPublicPricing?: boolean;
  showBillingIntervalToggle?: boolean;
  earlyAccessRequestsEnabled?: boolean;
}

const TIER_SUMMARIES: Readonly<Record<PlanTier, string>> = {
  free: "Full browser-side encryption for everyday personal sharing and occasional client transfers.",
  pro: "Unlimited File Requests & Client Rooms, Sign-Off Receipts, Redaction, Custom Branding & API.",
  team: "Team Approval, Audit Log exports, Custom Storage, Custom Domains & 3 team seats.",
};

const PRICING_FAQS = [
  {
    q: "Is core encryption really free with no trial countdown?",
    a: "Yes. Every Free account receives browser-side AES-256-GCM encryption, Passkey unlock, Delete after viewing, 6-digit email verification, passcode protection, Privacy Curtain, and Signed Deletion Certificates with no credit card required.",
  },
  {
    q: "What happens to active transfers if I downgrade from Pro or Team?",
    a: "Existing encrypted transfers, File Requests, and Client Rooms keep running until their scheduled expiration or manual burn. You simply create future items under Free limits until active counts fall back within plan quotas.",
  },
  {
    q: "How do Team seats and Organization MFA Enforcement work?",
    a: "The Team plan includes 3 seats ($29/mo) plus $9/mo per additional seat. Organization owners can require every team member to enroll a Passkey or Authenticator App (TOTP) before accessing shared folders, policies, or team drops.",
  },
  {
    q: "Can we store encrypted payloads in our own Cloudflare R2 or AWS S3 bucket?",
    a: "Yes. On the Team plan, you can connect your own S3-compatible bucket (Custom Storage) and even map your own verified custom hostname (such as docs.yourfirm.com) to your firm portal.",
  },
  {
    q: "Why doesn't Gateward charge per recipient or client guest?",
    a: "Recipients and clients never create accounts or need seats to download transfers, complete File Request checklists, or join a Client Room. Only senders in your firm count toward seats.",
  },
  {
    q: "How do cancellations and billing cycles work?",
    a: "You can switch between plans or cancel anytime directly inside Billing Settings. Cancellations take effect at the end of the current billing period with zero lock-in.",
  },
] as const;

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

export function PricingSection({
  isAuthenticated,
  openBetaMode = false,
  showPublicPricing = false,
  showBillingIntervalToggle = false,
  earlyAccessRequestsEnabled = true,
}: PricingSectionProps) {
  const [annual, setAnnual] = useState(false);
  const [mobileCompareTier, setMobileCompareTier] = useState<PlanTier>("pro");
  const showIntervalSwitch = showPublicPricing && showBillingIntervalToggle;
  const effectiveAnnual = showIntervalSwitch && annual;

  const freePlan = PLAN_CATALOG.free;
  const proPlan = PLAN_CATALOG.pro;
  const teamPlan = PLAN_CATALOG.team;

  const pricingFaqs = PRICING_FAQS.map((item) => {
    if (
      !showPublicPricing &&
      item.q === "How do Team seats and Organization MFA Enforcement work?"
    ) {
      return {
        ...item,
        a: "The Team plan includes 3 seats with optional extra seats as your firm grows. Organization owners can require every team member to enroll a Passkey or Authenticator App (TOTP) before accessing shared folders, policies, or team drops.",
      };
    }
    return item;
  });

  const comparisonRows: readonly {
    feature: string;
    free: string | boolean;
    pro: string | boolean;
    team: string | boolean;
  }[] = [
    {
      feature: "Browser-Side Encryption (AES-256-GCM)",
      free: true,
      pro: true,
      team: true,
    },
    {
      feature: "Delete after viewing & passcode protection (5-attempt lock)",
      free: true,
      pro: true,
      team: true,
    },
    {
      feature: "Passkey Unlock & 6-Digit Email Verification",
      free: true,
      pro: true,
      team: true,
    },
    {
      feature: "Privacy Curtain & Watermarked Previews",
      free: true,
      pro: true,
      team: true,
    },
    {
      feature: "Client-Side Multi-File ZIP Packaging",
      free: true,
      pro: true,
      team: true,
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
      feature: "Max Files per Bundle",
      free: `${freePlan.maxFilesPerBundle} files`,
      pro: `${proPlan.maxFilesPerBundle} files`,
      team: `${teamPlan.maxFilesPerBundle} files`,
    },
    {
      feature: "Active Outbound Links",
      free: `${freePlan.maxActiveTransfers} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Active File Requests",
      free: `${freePlan.maxActiveDropboxes} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Active Client Rooms",
      free: `${freePlan.maxActiveRooms} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Private Client Folders",
      free: `${freePlan.maxActiveMatters} active`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Reusable Request Templates",
      free: `${freePlan.maxTemplates} saved`,
      pro: "Unlimited",
      team: "Unlimited",
    },
    {
      feature: "Bulk Client Dispatch (CSV)",
      free: `${freePlan.maxBatchRecipients} recipients`,
      pro: `${proPlan.maxBatchRecipients} recipients`,
      team: `${teamPlan.maxBatchRecipients} recipients`,
    },
    {
      feature: "Sign-Off Receipts (1–5 Signers)",
      free: false,
      pro: true,
      team: true,
    },
    {
      feature: "In-Browser Document Redaction",
      free: false,
      pro: true,
      team: true,
    },
    {
      feature: "Custom Firm Branding",
      free: "Gateward default",
      pro: true,
      team: true,
    },
    {
      feature: "Audit Log & Compliance Pack Exports",
      free: false,
      pro: true,
      team: true,
    },
    {
      feature: "Webhooks & Developer API",
      free: false,
      pro: true,
      team: true,
    },
    {
      feature: "Team Approval (Multi-Member Unlock) & Org MFA",
      free: false,
      pro: false,
      team: true,
    },
    {
      feature: "Custom Storage (S3/R2) & Custom Domains",
      free: false,
      pro: false,
      team: true,
    },
    {
      feature: "Team Seats",
      free: `${freePlan.teamSeatAllowance} seat`,
      pro: `${proPlan.teamSeatAllowance} seat`,
      team: showPublicPricing
        ? `${teamPlan.teamSeatAllowance} seats (+$${teamPlan.extraSeatMonthlyPriceUsd ?? 9}/extra seat)`
        : `${teamPlan.teamSeatAllowance} seats (additional seats available)`,
    },
  ];

  function renderComparisonCell(
    value: string | boolean,
    highlight = false,
  ) {
    if (value === true) {
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-fg">
          <CheckIcon
            className={`h-3.5 w-3.5 ${highlight ? "text-accent" : "text-accent/80"}`}
          />
          <span>Included</span>
        </span>
      );
    }
    if (value === false) {
      return (
        <span className="text-muted" aria-label="Not included">
          –
        </span>
      );
    }
    return <span>{value}</span>;
  }

  return (
    <div>
      {/* Hero & Plan Cards Band */}
      <section className="gw-hero-wash border-b border-border bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
          <MarketingBreadcrumbs
            items={[{ label: "Home", href: "/" }, { label: "Pricing" }]}
            className="gw-animate-in mb-4"
          />

          <div className="flex flex-col items-start justify-between gap-5 lg:flex-row lg:items-end lg:gap-6">
            <div className="gw-animate-in max-w-2xl">
              <h1 className="font-display text-[1.9rem] leading-[1.12] font-semibold tracking-[-0.03em] text-fg sm:text-4xl lg:text-5xl">
                Pay for scale and team controls, never for encryption.
              </h1>
              <p className="mt-3.5 text-sm leading-relaxed text-fg-secondary sm:mt-4 sm:text-base">
                Every Gateward plan locks your files, passwords, and messages
                inside your browser before upload. Start free for everyday
                private sharing, or upgrade for larger files, 30-day retention,
                custom branding, Sign-Off Receipts, and team controls.
              </p>
            </div>

            {showIntervalSwitch && (
              <div
                role="group"
                aria-label="Billing interval"
                className="grid w-full grid-cols-2 items-center gap-1 rounded-xl border border-border bg-surface-subtle p-1 sm:inline-flex sm:w-auto"
              >
                <button
                  type="button"
                  aria-pressed={!annual}
                  onClick={() => setAnnual(false)}
                  className={`cursor-pointer rounded-lg px-3.5 py-2 text-center text-xs font-medium transition-all ${
                    !annual
                      ? "bg-surface text-fg shadow-xs ring-1 ring-border-strong"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  aria-pressed={annual}
                  onClick={() => setAnnual(true)}
                  className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-all sm:px-3.5 ${
                    annual
                      ? "bg-surface text-accent shadow-xs ring-1 ring-accent/30"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  <span>Yearly</span>
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                    Save 17%
                  </span>
                </button>
              </div>
            )}
          </div>

          {openBetaMode && (
            <AlertBanner
              variant="info"
              title="Free Open Beta: Start sending encrypted files free"
              className="mt-6 sm:mt-8"
            >
              Create a Free account right away with full browser-side
              encryption, passkeys, File Requests, Client Rooms, and signed
              deletion certificates (no credit card required). Self-serve Pro and
              Team billing is opening soon, and early beta upgrades are
              available{" "}
              <Link href="/contact?plan=pro" className="font-medium underline">
                on request
              </Link>
              .
            </AlertBanner>
          )}

          <div className="gw-animate-in gw-animate-delay-1 mt-8 grid gap-5 sm:mt-10 lg:grid-cols-3 lg:gap-6">
            {PLAN_TIERS.map((tier) => {
              const plan = PLAN_CATALOG[tier];
              const price = effectiveAnnual
                ? plan.annualMonthlyPriceUsd
                : plan.monthlyPriceUsd;
              const isPaidHidden = tier !== "free" && !showPublicPricing;
              const highlighted = openBetaMode ? tier === "free" : tier === "pro";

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
                        "Unlimited File Requests, Client Rooms & Folders",
                        "Sign-Off Receipts & in-browser Redaction",
                        "Custom Branding, Webhooks & Developer API",
                      ]
                    : [
                        `${formatPlanSize(plan.maxTransferSizeBytes)} max file size`,
                        `${formatTtlLimit(plan.maxTtlSeconds)} retention`,
                        showPublicPricing
                          ? `${plan.teamSeatAllowance} seats included (+$${plan.extraSeatMonthlyPriceUsd ?? 9}/extra seat)`
                          : `${plan.teamSeatAllowance} seats included (additional seats available)`,
                        "Team Approval & Organization MFA Enforcement",
                        "Custom Storage (S3/R2) & Custom Domains",
                      ];

              const signupHref =
                tier === "free"
                  ? "/signup"
                  : `/signup?plan=${tier}&interval=${effectiveAnnual ? "yearly" : "monthly"}`;

              return (
                <Card
                  key={tier}
                  variant={highlighted ? "accent" : "default"}
                  padding="lg"
                  className={`flex flex-col justify-between ${
                    highlighted
                      ? "ring-1 ring-accent/30 gw-shadow-hero"
                      : ""
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-lg font-semibold text-fg">
                        {plan.displayName}
                      </h2>
                      {openBetaMode ? (
                        tier === "free" ? (
                          <Badge variant="success" size="sm">
                            Open now
                          </Badge>
                        ) : (
                          <Badge variant="neutral" size="sm">
                            Coming soon
                          </Badge>
                        )
                      ) : (
                        highlighted && (
                          <Badge variant="accent" size="sm">
                            Recommended
                          </Badge>
                        )
                      )}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                      {TIER_SUMMARIES[tier]}
                    </p>

                    <div
                      key={effectiveAnnual ? "yr" : "mo"}
                      className="gw-animate-panel mt-5 border-y border-border py-4"
                    >
                      {isPaidHidden ? (
                        <>
                          <div className="flex items-baseline gap-1.5">
                            <span className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
                              Coming soon
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-muted">
                            {tier === "team"
                              ? `${plan.teamSeatAllowance} seats included · Pricing announced soon`
                              : "Pricing announced before paid billing opens"}
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-1.5">
                            <span className="font-display text-3xl font-semibold tracking-tight tabular-nums text-fg sm:text-4xl">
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
                              {effectiveAnnual
                                ? "Billed yearly at $120/yr ($12/mo billed monthly)"
                                : showIntervalSwitch
                                  ? "or $10/mo when billed yearly"
                                  : "Billed monthly"}
                            </p>
                          )}
                          {tier === "team" && (
                            <p className="mt-1 text-xs text-muted">
                              {showIntervalSwitch
                                ? "Flat rate monthly or yearly · "
                                : "Billed monthly · "}
                              +${plan.extraSeatMonthlyPriceUsd ?? 9}/extra seat
                              per month
                            </p>
                          )}
                          {tier === "free" && (
                            <p className="mt-1 text-xs text-muted">
                              Free forever · No credit card required
                            </p>
                          )}
                        </>
                      )}
                    </div>

                    <ul className="mt-5 space-y-2.5 text-xs text-fg-secondary">
                      {bullets.map((bullet) => (
                        <li key={bullet} className="flex items-start gap-2">
                          <CheckIcon
                            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                              highlighted ? "text-accent" : "text-accent/80"
                            }`}
                          />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-7 space-y-2">
                    <Link
                      href={
                        openBetaMode
                          ? tier === "free"
                            ? isAuthenticated
                              ? "/app"
                              : "/signup"
                            : earlyAccessRequestsEnabled
                              ? `/contact?plan=${tier}`
                              : "/contact"
                          : isAuthenticated
                            ? "/app/billing"
                            : signupHref
                      }
                      className={buttonStyles({
                        variant: highlighted ? "primary" : "secondary",
                        size: "md",
                        fullWidth: true,
                      })}
                    >
                      {openBetaMode
                        ? tier === "free"
                          ? isAuthenticated
                            ? "Open Workspace"
                            : "Create Free Account"
                          : earlyAccessRequestsEnabled
                            ? "Request Early Access"
                            : "Contact Us"
                        : isAuthenticated
                          ? "Manage Plan in App"
                          : tier === "free"
                            ? "Create Free Account"
                            : `Start with ${plan.displayName}`}
                    </Link>
                    {tier === "free" && (
                      <p className="text-center text-[11px] text-muted">
                        No credit card required · Core security always free
                      </p>
                    )}
                    {tier === "pro" && (
                      <p className="text-center text-[11px] text-muted">
                        {openBetaMode
                          ? "Self-serve billing opening soon"
                          : "Switch plans or cancel anytime"}
                      </p>
                    )}
                    {tier === "team" && (
                      <p className="text-center text-[11px] text-muted">
                        Includes B2B{" "}
                        <Link
                          href="/legal/dpa"
                          className="text-accent underline hover:text-accent-hover"
                        >
                          Data Processing Addendum (DPA)
                        </Link>
                        {openBetaMode ? " · Opening soon" : "."}
                      </p>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>

          <AlertBanner
            variant="success"
            title="Security Guarantee: Core Privacy Is Never Paywalled"
            className="mt-8"
          >
            Browser-side encryption, Passkey unlock, passcode protection,
            6-digit email verification, Delete after viewing, Client-Side ZIP
            packaging, and Client Rooms are included on every Free account. Paid
            plans only scale file size, retention length, Sign-Off Receipts,
            branding, and team governance.
          </AlertBanner>
        </div>
      </section>

      {/* Plan Comparison Matrix Band */}
      <MarketingSection
        tone="canvas"
        eyebrow="Full breakdown"
        title="Plan & feature comparison"
        description="Every plan includes full browser-side encryption and link-preview protection."
      >
        {/* Mobile tabbed single-card comparison (compact & readable on 390px screens) */}
        <div className="space-y-4 md:hidden">
          <div
            role="tablist"
            aria-label="Compare plan tier capabilities"
            className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface-subtle p-1"
          >
            {PLAN_TIERS.map((tier) => {
              const selected = mobileCompareTier === tier;
              return (
                <button
                  key={tier}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setMobileCompareTier(tier)}
                  className={`cursor-pointer rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                    selected
                      ? tier === "pro"
                        ? "bg-surface text-accent shadow-xs ring-1 ring-accent/30"
                        : "bg-surface text-fg shadow-xs ring-1 ring-border-strong"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  {PLAN_CATALOG[tier].displayName}
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            className="divide-y divide-border rounded-2xl border border-border bg-surface gw-shadow-card"
          >
            {comparisonRows.map((row) => (
              <div
                key={row.feature}
                className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <span className="font-medium text-fg">{row.feature}</span>
                <span className="shrink-0 text-right font-medium text-fg-secondary">
                  {renderComparisonCell(
                    row[mobileCompareTier],
                    mobileCompareTier === "pro",
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Desktop 4-column comparison table */}
        <div className="hidden overflow-x-auto rounded-2xl border border-border bg-surface gw-shadow-card md:block">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-xs font-semibold text-fg">
                <th className="px-5 py-4">Capability</th>
                <th className="px-5 py-4">Free</th>
                <th className="bg-accent-soft/50 px-5 py-4 text-accent">
                  Pro (Recommended)
                </th>
                <th className="px-5 py-4">Team</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {comparisonRows.map((row) => (
                <tr key={row.feature} className="hover:bg-surface-subtle/60">
                  <td className="px-5 py-3.5 font-medium text-fg">
                    {row.feature}
                  </td>
                  <td className="px-5 py-3.5 text-fg-secondary">
                    {renderComparisonCell(row.free)}
                  </td>
                  <td className="bg-accent-soft/25 px-5 py-3.5 font-medium text-fg">
                    {renderComparisonCell(row.pro, true)}
                  </td>
                  <td className="px-5 py-3.5 text-fg-secondary">
                    {renderComparisonCell(row.team)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </MarketingSection>

      {/* Pricing & Billing FAQ Band */}
      <MarketingSection
        tone="white"
        eyebrow="Questions"
        title="Pricing & billing FAQ"
        description="Straightforward answers on free allowances, team seats, custom storage, and cancellations."
      >
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card">
          {pricingFaqs.map((item) => (
            <details key={item.q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-semibold text-fg transition-colors hover:bg-canvas/60 sm:px-6 sm:text-base">
                <span>{item.q}</span>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
              </summary>
              <div className="border-t border-border/70 bg-canvas/40 px-5 py-4 text-sm leading-relaxed text-fg-secondary sm:px-6">
                {item.a}
              </div>
            </details>
          ))}
        </div>

        <p className="mt-8 border-t border-border pt-6 text-xs leading-relaxed text-muted">
          Paid subscriptions automatically renew until canceled in Account
          Billing Settings and are non-refundable once billed, except as
          described in our{" "}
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
          . Need custom volume or a question answered before signing up?{" "}
          <Link href="/contact" className="text-accent underline">
            Contact our team
          </Link>
          .
        </p>
      </MarketingSection>

      <MarketingCtaBand
        title="Start free and upgrade only when your workflow grows"
        description="Launch your first browser-encrypted link, checklist, or Client Room in under a minute."
        primaryCta={{
          href: isAuthenticated
            ? openBetaMode
              ? "/app"
              : "/app/billing"
            : "/signup",
          label: isAuthenticated
            ? openBetaMode
              ? "Open Workspace"
              : "Open Billing Settings"
            : "Get started free",
        }}
        secondaryCta={{
          href: "/compare",
          label: "Compare Gateward",
        }}
      />
    </div>
  );
}
