import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { CheckIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/compare/client-portals",
  title: "Gateward vs. Traditional Client Portals",
  description:
    "Traditional portals slow clients down with password resets. Gateward gives clients guided upload checklists and temporary rooms encrypted in the browser.",
  ogDescription:
    "Compare legacy password-gated client portals with Gateward's guided checklists, QR scanning, and zero-knowledge privacy.",
});

const COMPARISON_ROWS = [
  {
    dimension: "Client onboarding experience",
    portals: "Invite email -> password creation -> MFA setup -> forgotten password resets",
    gateward: "Open private link or verify with a 6-digit email code",
  },
  {
    dimension: "Paper-to-digital scanning",
    portals: "Clients photograph docs, email to themselves, then upload",
    gateward: "Built-in phone QR scanner uploads pages straight into checklist slots",
  },
  {
    dimension: "Vendor access to client files",
    portals: "Portal vendor stores plaintext or holds server decryption keys",
    gateward: "Browser-only encryption (Gateward never holds unlock keys)",
  },
  {
    dimension: "Long-term tax/legal archiving",
    portals: "Designed for multi-year document retrieval & billing",
    gateward: "Intentionally short-lived (max 7d Free, 30d Pro/Team) so old liabilities disappear",
  },
  {
    dimension: "Firm branding & domain",
    portals: "Often locked to expensive enterprise tiers",
    gateward: "Branded Firm Portals and custom hostnames built in",
  },
  {
    dimension: "Support tickets from clients",
    portals: "High password-reset load ahead of tax and closing deadlines",
    gateward: "Minimal friction across desktop and mobile browsers",
  },
] as const;

export default async function CompareClientPortalsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Compare", href: "/compare" },
          { label: "Gateward vs. Client Portals" },
        ]}
        eyebrow="Comparison · Gateward vs. Client Portals"
        title="Your clients don't want another portal login."
        description="Traditional client portals work well for multi-year tax archives, yet half of clients still email attachments because they forgot their portal password. Gateward removes the login wall."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Create a checklist link" : "Get started free",
        }}
        secondaryCta={{
          href: "/solutions/accounting",
          label: "See CPA & Accounting workflow",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Side-by-side"
        title="Traditional portals vs. streamlined encrypted collection"
        description="Keep long-term records inside your practice archive, and use Gateward to collect and deliver documents effortlessly."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          <div className="p-6 sm:p-7">
            <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
              When traditional portals make sense
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-secondary">
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Clients expect to log in years later to download prior tax returns or billing statements.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Tight integration with legacy practice-management billing or e-signature suites is required.
                </span>
              </li>
            </ul>
          </div>

          <div className="bg-canvas/55 p-6 sm:p-7">
            <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
              Why teams add or switch to Gateward
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-secondary">
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  New prospects, elderly clients, and busy executives finish uploads in seconds without registration.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  End-of-engagement cleanup is automatic, reducing breach blast radius permanently.
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Mobile stacked comparison cards */}
        <div className="mt-8 space-y-3 md:hidden">
          {COMPARISON_ROWS.map((row) => (
            <div
              key={row.dimension}
              className="rounded-2xl border border-border bg-surface p-4 gw-shadow-card"
            >
              <h3 className="font-display text-sm font-semibold text-fg">
                {row.dimension}
              </h3>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="rounded-xl bg-surface-subtle px-3 py-2">
                  <dt className="font-medium text-muted">
                    Traditional client portals
                  </dt>
                  <dd className="mt-0.5 text-fg-secondary">{row.portals}</dd>
                </div>
                <div className="rounded-xl border border-accent/20 bg-accent-soft/35 px-3 py-2">
                  <dt className="font-semibold text-accent">Gateward</dt>
                  <dd className="mt-0.5 font-medium text-fg">{row.gateward}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>

        <div className="mt-8 hidden overflow-x-auto rounded-2xl border border-border bg-surface gw-shadow-card md:block">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-subtle text-xs font-medium text-muted">
                <th className="px-5 py-3.5">Capability</th>
                <th className="px-5 py-3.5">Traditional client portals</th>
                <th className="px-5 py-3.5 text-accent">Gateward</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.dimension}>
                  <td className="px-5 py-3.5 font-medium text-fg">
                    {row.dimension}
                  </td>
                  <td className="px-5 py-3.5 text-fg-secondary">{row.portals}</td>
                  <td className="px-5 py-3.5 font-medium text-fg">
                    {row.gateward}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </MarketingSection>

      <MarketingSection tone="white" eyebrow="Other comparisons" title="Keep exploring">
        <div className="flex flex-col gap-2.5 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
          <Link href="/compare/email" className="font-medium text-accent hover:underline">
            Compare Gateward vs. Email Attachments
          </Link>
          <span className="hidden text-muted sm:inline" aria-hidden="true">
            ·
          </span>
          <Link href="/compare/cloud-drives" className="font-medium text-accent hover:underline">
            Compare Gateward vs. Google Drive &amp; Dropbox
          </Link>
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Send your first checklist upload link with zero client passwords"
        description="Clients see your branding, slot list, and QR phone scanner immediately and never get stuck on a login prompt."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Create checklist File Request" : "Get started free",
        }}
        secondaryCta={{ href: "/product/dropboxes", label: "Explore File Requests" }}
      />
    </div>
  );
}
