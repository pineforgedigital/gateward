import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  AlertBanner,
  ArrowRightIcon,
  BuildingIcon,
  CheckIcon,
  CodeIcon,
  FolderLockIcon,
  SendIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Solutions by Industry | Gateward",
  description:
    "Explore how CPA & tax firms, law firms, agencies, and IT security teams use Gateward for zero-login client transfers, checklists, and verifiable deletion.",
  openGraph: {
    title: "Solutions by Industry | Gateward",
    description:
      "Browser-encrypted workflows built for accounting, legal, consulting, and security teams.",
    type: "website",
  },
};

const INDUSTRY_HUBS = [
  {
    href: "/solutions/accounting",
    segment: "CPA & Tax Advisory Firms",
    headline: "Zero-onboarding tax returns, W-9s & client intake",
    summary:
      "Replace clunky client portals and unencrypted attachments with branded upload checklists, local phone QR scanning, and bulk tax-season dispatches.",
    highlights: [
      "Checklist document slots with review & replacements",
      "Bulk client dispatch from CSV",
      "Branded firm portals without client passwords",
    ],
    icon: "accounting" as const,
  },
  {
    href: "/solutions/legal",
    segment: "Law Firms & Legal Operations",
    headline: "Confidential Client Folders & multi-signer confirmations",
    summary:
      "Keep client names private with encrypted Client Folders, require sequential Sign-Off Receipts, and purge closing rooms cleanly.",
    highlights: [
      "Private Client Folders & temporary Client Rooms",
      "1–5 signer Sign-Off Receipts",
      "One-click Close & burn with deletion certificates",
    ],
    icon: "legal" as const,
  },
  {
    href: "/solutions/agencies",
    segment: "Agencies, MSPs & Consultants",
    headline: "Safer credential, .env & deliverable transfers",
    summary:
      "Stop leaving database passwords and client IDs in Slack or email threads. Share 6-digit email-verified links with automatic self-destruct.",
    highlights: [
      "6-digit email verification code",
      "In-browser image redaction & PII pre-flight warnings",
      "15-second Undo-Send before external delivery",
    ],
    icon: "agencies" as const,
  },
  {
    href: "/solutions/it-security",
    segment: "IT & Security Teams",
    headline: "Custom Storage isolation, Team Approval & auditor packs",
    summary:
      "Route encrypted data to your own S3 or Cloudflare R2 bucket, enforce team-wide rules, automate with scoped API keys & webhooks, and verify audit chains offline.",
    highlights: [
      "Custom Storage (S3 & Cloudflare R2)",
      "Team Approval & policy guardrails",
      "Scoped API keys, HMAC webhooks & compliance packs",
    ],
    icon: "security" as const,
  },
] as const;

const COMPARE_LINKS = [
  {
    href: "/compare/email",
    title: "Gateward vs. Email Attachments",
    description:
      "See why email leaves permanent copies across relays and how split-key links prevent inbox leaks.",
  },
  {
    href: "/compare/cloud-drives",
    title: "Gateward vs. Google Drive & Dropbox",
    description:
      "Compare permanent shared folders with auto-deleting transfers requiring zero client logins.",
  },
  {
    href: "/compare/client-portals",
    title: "Gateward vs. Traditional Client Portals",
    description:
      "Understand when a permanent portal makes sense, and why password-free File Requests boost completion rates.",
  },
] as const;

function renderIndustryBadge(icon: (typeof INDUSTRY_HUBS)[number]["icon"]) {
  if (icon === "accounting") {
    return (
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sage-soft text-sage-fg">
        <BuildingIcon className="h-5 w-5" />
      </span>
    );
  }
  if (icon === "legal") {
    return (
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-bronze-soft text-bronze-fg">
        <FolderLockIcon className="h-5 w-5" />
      </span>
    );
  }
  if (icon === "agencies") {
    return (
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
        <CodeIcon className="h-5 w-5" />
      </span>
    );
  }
  return (
    <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-info-soft text-info-fg">
      <ShieldIcon className="h-5 w-5" />
    </span>
  );
}

export default async function SolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Solutions" },
        ]}
        eyebrow="Workflows & industries"
        title="Private sharing for everyday use and client-facing teams."
        description="Use Gateward personally for passwords, bank details, and private files, or roll out zero-login checklists and Client Folders across your firm."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how it works",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Pick your workflow"
        title="Built for individuals and specialized teams"
        description="Start with a quick personal transfer or pick an industry guide below for recommended templates, security rules, and client flows."
      >
        <Link
          href="/product/send"
          className="gw-card-lift group mb-6 flex flex-col justify-between gap-5 rounded-2xl border border-accent/25 bg-surface p-7 gw-shadow-card md:flex-row md:items-center"
        >
          <div className="max-w-2xl space-y-2">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <SendIcon className="h-5 w-5" />
              </span>
              <span className="text-xs font-semibold text-accent">
                Personal &amp; Everyday
              </span>
            </div>
            <h3 className="pt-1 font-display text-xl font-semibold tracking-tight text-fg">
              Share passwords, bank details, and private files without leaving copies behind
            </h3>
            <p className="text-sm leading-relaxed text-fg-secondary">
              Send a Wi-Fi password, routing number, tax PDF, or ID scan with a
              single-view burn link or 24-hour timer. Your recipient opens it
              in any browser with zero signup.
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-accent transition-transform group-hover:translate-x-0.5">
            <span>Explore Send files &amp; secrets</span>
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </span>
        </Link>

        <div className="grid gap-6 md:grid-cols-2">
          {INDUSTRY_HUBS.map((sol) => (
            <Link
              key={sol.href}
              href={sol.href}
              className="gw-card-lift group flex flex-col justify-between rounded-2xl border border-border bg-surface p-7 gw-shadow-card"
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  {renderIndustryBadge(sol.icon)}
                  <span className="text-xs font-semibold text-muted">
                    {sol.segment}
                  </span>
                </div>

                <h3 className="mt-5 font-display text-xl font-semibold tracking-tight text-fg">
                  {sol.headline}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
                  {sol.summary}
                </p>
              </div>

              <div className="mt-6 space-y-4 border-t border-border pt-5">
                <ul className="space-y-2 text-xs text-fg-secondary">
                  {sol.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent transition-transform group-hover:translate-x-0.5">
                  <span>View {sol.segment} guide</span>
                  <ArrowRightIcon className="h-3.5 w-3.5" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      </MarketingSection>

      <MarketingSection
        tone="white"
        eyebrow="Honest comparisons"
        title="How Gateward compares to what you use today"
        description="Gateward is built for short-lived encrypted transfers, not permanent cloud storage. Compare trade-offs openly before switching."
      >
        <div className="grid gap-5 md:grid-cols-3">
          {COMPARE_LINKS.map((cmp) => (
            <Link
              key={cmp.href}
              href={cmp.href}
              className="group flex flex-col justify-between rounded-2xl border border-border bg-canvas p-6 transition-colors hover:border-accent/50 hover:bg-surface"
            >
              <div>
                <h3 className="font-display text-base font-semibold text-fg">
                  {cmp.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                  {cmp.description}
                </p>
              </div>
              <span className="mt-5 inline-flex items-center gap-1 text-xs font-medium text-accent">
                <span>Read honest comparison</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </span>
            </Link>
          ))}
        </div>

        <AlertBanner
          variant="info"
          title="Honest architectural scope"
          className="mt-8"
        >
          Every file, File Request, and Client Room automatically expires within 7
          days on Free (or up to 30 days on Pro &amp; Team). Gateward is intentionally
          not a permanent password manager or HIPAA-certified electronic health record store. Review{" "}
          <Link href="/security" className="text-accent underline">
            Security Architecture
          </Link>{" "}
          or test cryptography live inside{" "}
          <Link href="/verify" className="text-accent underline">
            Verification Tools
          </Link>
          .
        </AlertBanner>
      </MarketingSection>

      <MarketingCtaBand
        title="Put zero-login encrypted transfers in front of your next client"
        description="Start free or set up a Team workspace with custom branding, Client Folders, and verified domains."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/pricing",
          label: "View pricing",
        }}
        tertiaryCta={{
          href: "/verify",
          label: "Verify live",
        }}
      />
    </div>
  );
}
