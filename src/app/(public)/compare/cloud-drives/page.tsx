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
  path: "/compare/cloud-drives",
  title: "Gateward vs. Google Drive & Dropbox",
  description:
    "Cloud drives excel at long-term team storage. Gateward is built for temporary, browser-encrypted transfers and automatic deletion.",
  ogDescription:
    "Compare permanent shared folders with Gateward's self-destructing encrypted transfers and File Requests.",
});

const COMPARISON_ROWS = [
  {
    dimension: "Core purpose",
    drives: "Permanent team workspace and real-time file co-editing",
    gateward: "Temporary encrypted transfers & client document collection",
  },
  {
    dimension: "Server-side encryption privacy",
    drives: "Provider holds encryption keys and can scan/index files",
    gateward: "Files, filenames & notes lock inside your browser before upload",
  },
  {
    dimension: "Forgotten public link risk",
    drives: "Shared folders often stay public indefinitely unless manually audited",
    gateward: "Mandatory countdown timer (1 open or 1 hour up to 7d Free / 30d Pro & Team)",
  },
  {
    dimension: "Collecting files from external clients",
    drives: "Often pushes clients to sign into Google/Microsoft or hit quota walls",
    gateward: "Guided File Request checklists & mobile camera uploads",
  },
  {
    dimension: "Sensitive preview controls",
    drives: "Downloads are unwatermarked unless Enterprise controls are configured",
    gateward: "Watermarked browser memory previews, local redaction & EXIF scrub",
  },
  {
    dimension: "Tamper-proof cleanup record",
    drives: "Files sit in Trash/version history for 30+ days",
    gateward: "Cryptographic purge + Verified Deletion Certificate",
  },
] as const;

export default async function CompareCloudDrivesPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Compare", href: "/compare" },
          { label: "Gateward vs. Cloud Drives" },
        ]}
        eyebrow="Comparison · Gateward vs. Cloud Drives"
        title="Cloud drives are for permanent storage. Gateward is for private transfers."
        description="Google Drive, OneDrive, and Dropbox are unbeatable when teams collaborate on working drafts for months. Gateward handles the risky moment files cross company boundaries."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Different tools for different jobs"
        title="When to keep a cloud drive vs. use Gateward"
        description="You shouldn't replace Google Drive with Gateward; you should stop leaving tax IDs and credentials in shared Drive links."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          <div className="p-6 sm:p-7">
            <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
              Where Google Drive &amp; Dropbox win
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-secondary">
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Multi-person live co-editing in Docs, Sheets, and shared team libraries.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Long-term desktop sync and multi-year version history across internal teams.
                </span>
              </li>
            </ul>
          </div>

          <div className="bg-canvas/55 p-6 sm:p-7">
            <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
              Where Gateward replaces risky shared links
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-secondary">
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Collecting IDs, bank statements, and W-2s from external clients with zero login friction.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Ensuring temporary transfers self-destruct cleanly instead of lingering with stale link permissions.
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
                    Google Drive / Dropbox
                  </dt>
                  <dd className="mt-0.5 text-fg-secondary">{row.drives}</dd>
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
                <th className="px-5 py-3.5">Google Drive / Dropbox</th>
                <th className="px-5 py-3.5 text-accent">Gateward</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.dimension}>
                  <td className="px-5 py-3.5 font-medium text-fg">
                    {row.dimension}
                  </td>
                  <td className="px-5 py-3.5 text-fg-secondary">{row.drives}</td>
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
          <Link href="/compare/client-portals" className="font-medium text-accent hover:underline">
            Compare Gateward vs. Traditional Client Portals
          </Link>
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Stop leaving sensitive client links open in shared folders"
        description="Switch sensitive client transfers to encrypted links that delete themselves on schedule."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Open File Requests" : "Get started free",
        }}
        secondaryCta={{ href: "/product/dropboxes", label: "Explore File Requests" }}
      />
    </div>
  );
}
