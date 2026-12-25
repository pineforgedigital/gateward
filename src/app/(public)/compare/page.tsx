import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  ArrowRightIcon,
  CheckIcon,
  InboxIcon,
  MailIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Compare Gateward | Email, Cloud Drives & Client Portals",
  description:
    "Compare Gateward side-by-side against email attachments, cloud drives (Google Drive & Dropbox), and traditional password-gated client portals.",
  openGraph: {
    title: "Compare Gateward | Email, Cloud Drives & Client Portals",
    description:
      "When to keep email or cloud storage, and when browser-encrypted short-lived transfers belong in between.",
    type: "website",
  },
};

const MATRIX_ROWS = [
  {
    criterion: "Browser-side encryption (server blind)",
    gateward: "Yes (encrypted before upload)",
    email: "No (plaintext on mail relays)",
    drives: "No (provider holds keys)",
    portals: "Rarely (most decrypt server-side)",
  },
  {
    criterion: "Client friction & onboarding",
    gateward: "Open link or enter 6-digit email code",
    email: "Yes",
    drives: "Often requires Google/MS login",
    portals: "No (forced portal registration)",
  },
  {
    criterion: "Auto-deletion lifecycle",
    gateward: "1 view, or 1h–7d (Free) / 30d (Pro)",
    email: "Lives forever in Sent & Inbox",
    drives: "Stays shared until audited",
    portals: "Kept indefinitely by default",
  },
  {
    criterion: "Link-preview bot protection",
    gateward: "Yes (requires explicit click to unlock)",
    email: "No",
    drives: "No",
    portals: "No",
  },
  {
    criterion: "Guided checklists & phone QR scan",
    gateward: "Built in on every File Request",
    email: "No (messy reply chains)",
    drives: "Unstructured folders only",
    portals: "Clunky upload forms",
  },
  {
    criterion: "Two-way temporary Client Rooms",
    gateward: "Included with PIN & ZIP bundling",
    email: "Unencrypted reply threads",
    drives: "Permanent shared folders",
    portals: "Ticket-style message boards",
  },
  {
    criterion: "Signed deletion proof",
    gateward: "Ed25519 receipts & offline verify",
    email: "None",
    drives: "30-day Trash retention",
    portals: "Audit log owned by vendor",
  },
  {
    criterion: "Best used for",
    gateward: "Moving sensitive files & intake",
    email: "Everyday conversation & scheduling",
    drives: "Internal team co-editing",
    portals: "Multi-year static client archives",
  },
] as const;

const DEEP_DIVES = [
  {
    href: "/compare/email",
    icon: MailIcon,
    title: "Gateward vs. Email Attachments",
    description:
      "Why email should stay your conversation layer while tax packages, IDs, and passwords move through auto-deleting links.",
    highlights: [
      "Eliminates permanent Sent/Inbox attachments",
      "Prevents wrong-recipient leaks with 15s Undo-Send",
    ],
  },
  {
    href: "/compare/cloud-drives",
    icon: ShieldIcon,
    title: "Gateward vs. Cloud Drives",
    description:
      "Why Google Drive and Dropbox work for long-term co-editing while Gateward stops forgotten public share links.",
    highlights: [
      "Zero client quota errors or account prompts",
      "Files, filenames & notes scrambled locally before upload",
    ],
  },
  {
    href: "/compare/client-portals",
    icon: InboxIcon,
    title: "Gateward vs. Client Portals",
    description:
      "How password-free checklists and built-in phone QR scanning raise client completion rates before busy deadlines.",
    highlights: [
      "Zero forgotten-password support tickets",
      "Branded firm portals (/p/[slug]) & custom domains",
    ],
  },
] as const;

export default async function CompareHubPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Compare" }]}
        eyebrow="Honest comparisons"
        title="Know when to use Gateward alongside email, cloud drives, and portals."
        description="Gateward isn't trying to replace your inbox, team file cabinet, or multi-year document archive. It solves the risky middle step: moving sensitive client files across company boundaries safely."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/pricing",
          label: "See Free, Pro & Team plans",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Side-by-side matrix"
        title="How Gateward compares across key privacy & client workflows"
        description="Evaluate client friction, encryption boundaries, and automatic cleanup across all four approaches."
      >
        {/* Mobile stacked comparison cards */}
        <div className="space-y-3 md:hidden">
          {MATRIX_ROWS.map((row) => (
            <div
              key={row.criterion}
              className="rounded-2xl border border-border bg-surface p-4 gw-shadow-card"
            >
              <h3 className="font-display text-sm font-semibold text-fg">
                {row.criterion}
              </h3>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="rounded-xl border border-accent/20 bg-accent-soft/35 px-3 py-2">
                  <dt className="font-semibold text-accent">Gateward</dt>
                  <dd className="mt-0.5 flex items-start gap-1.5 font-medium text-fg">
                    <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                    <span>{row.gateward}</span>
                  </dd>
                </div>
                <div className="rounded-xl bg-surface-subtle px-3 py-2">
                  <dt className="font-medium text-muted">Email attachments</dt>
                  <dd className="mt-0.5 text-fg-secondary">{row.email}</dd>
                </div>
                <div className="rounded-xl bg-surface-subtle px-3 py-2">
                  <dt className="font-medium text-muted">Cloud drives</dt>
                  <dd className="mt-0.5 text-fg-secondary">{row.drives}</dd>
                </div>
                <div className="rounded-xl bg-surface-subtle px-3 py-2">
                  <dt className="font-medium text-muted">Client portals</dt>
                  <dd className="mt-0.5 text-fg-secondary">{row.portals}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>

        {/* Desktop 5-column comparison matrix */}
        <div className="hidden overflow-x-auto rounded-2xl border border-border bg-surface gw-shadow-card md:block">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-xs font-semibold text-fg">
                <th className="px-5 py-4">Evaluation criteria</th>
                <th className="bg-accent-soft/50 px-5 py-4 text-accent">
                  Gateward
                </th>
                <th className="px-5 py-4">Email attachments</th>
                <th className="px-5 py-4">Cloud drives</th>
                <th className="px-5 py-4">Client portals</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {MATRIX_ROWS.map((row) => (
                <tr key={row.criterion} className="hover:bg-surface-subtle/60">
                  <td className="px-5 py-3.5 font-medium text-fg">
                    {row.criterion}
                  </td>
                  <td className="bg-accent-soft/20 px-5 py-3.5 font-medium text-fg">
                    <span className="inline-flex items-start gap-2">
                      <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                      <span>{row.gateward}</span>
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-fg-secondary">{row.email}</td>
                  <td className="px-5 py-3.5 text-fg-secondary">{row.drives}</td>
                  <td className="px-5 py-3.5 text-fg-secondary">
                    {row.portals}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </MarketingSection>

      <MarketingSection
        tone="white"
        eyebrow="Detailed guides"
        title="Read each head-to-head comparison"
        description="Dive deeper into practical workflows, team rollout trade-offs, and day-to-day examples."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          {DEEP_DIVES.map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.href}
                href={card.href}
                className="group flex flex-col justify-between p-6 transition-colors hover:bg-canvas/70 sm:p-7"
              >
                <div>
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface-subtle text-fg transition-colors group-hover:border-accent/30 group-hover:bg-accent-soft/60 group-hover:text-accent">
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 font-display text-lg font-semibold tracking-[-0.015em] text-fg">
                    {card.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                    {card.description}
                  </p>
                  <ul className="mt-4 space-y-2 text-xs text-fg-secondary">
                    {card.highlights.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-2">
                        <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <span className="mt-6 inline-flex items-center gap-1.5 border-t border-border pt-4 text-xs font-semibold text-accent">
                  <span>Read full comparison</span>
                  <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            );
          })}
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Ready to move sensitive client transfers out of the inbox?"
        description="Launch your first browser-encrypted link, File Request, or Client Room free in under a minute."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how Gateward works",
        }}
      />
    </div>
  );
}
