import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { AlertTriangleIcon, CheckIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/compare/email",
  title: "Gateward vs. Email Attachments",
  description:
    "When plain email works well, where sensitive email attachments break down, and how Gateward keeps files locked and auto-deleted.",
  ogDescription:
    "Compare standard email attachments against browser-encrypted links, 6-digit email codes, and automatic self-destruct.",
});

const COMPARISON_ROWS = [
  {
    dimension: "Who can read the file on the server",
    email: "Mail providers, relays, and anyone with inbox access",
    gateward: "Only the intended recipient inside their browser",
  },
  {
    dimension: "Lifespan after sending",
    email: "Lives forever in both Sent and Inbox folders",
    gateward: "Auto-deletes after 1 view or 1 hour up to 7d (Free) / 30d (Pro & Team)",
  },
  {
    dimension: "Wrong-recipient recovery",
    email: "Impossible once delivered outside your mail domain",
    gateward: "15-second Undo-Send + instant Kill Switch deletion",
  },
  {
    dimension: "File size limit",
    email: "Typically 10–25 MB per message",
    gateward: "Up to 100 MB (Free) / 2 GB (Pro) / 5 GB (Team) streamed chunks",
  },
  {
    dimension: "Proof of delivery or erasure",
    email: "Unreliable read receipts; no proof of erasure",
    gateward: "Signed delivery confirmations & deletion certificates",
  },
  {
    dimension: "Everyday conversation & scheduling",
    email: "Universal standard (keep using email for scheduling)",
    gateward: "Built specifically for sensitive files, IDs, tax docs & keys",
  },
] as const;

export default async function CompareEmailPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Compare", href: "/compare" },
          { label: "Gateward vs. Email" },
        ]}
        eyebrow="Comparison · Gateward vs. Email"
        title="Keep email for conversations. Move sensitive files out of the inbox."
        description="Email is unbeatable for quick scheduling and updates. But attaching tax returns, passports, or passwords creates permanent plaintext copies on multiple mail servers."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send a private link" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how Gateward works",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Side-by-side"
        title="Where email shines vs. where Gateward fits"
        description="Use both together: send normal notes by email, and drop sensitive attachments or credentials through Gateward."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          <div className="p-6 sm:p-7">
            <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
              What email attachments do well
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-secondary">
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Everyone already has an email address and checks their inbox daily.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Great for public PDFs, brochures, invoices without SSNs, and meeting agendas.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
                <span>
                  Automatically creates a searchable archive when permanence is desirable.
                </span>
              </li>
            </ul>
          </div>

          <div className="bg-canvas/55 p-6 sm:p-7">
            <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
              Where sensitive email attachments break down
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-fg-secondary">
              <li className="flex items-start gap-2.5">
                <AlertTriangleIcon className="mt-1 h-4 w-4 shrink-0 text-warning" />
                <span>
                  Attachments sit unencrypted in Sent folders and backups years after an engagement ends.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <AlertTriangleIcon className="mt-1 h-4 w-4 shrink-0 text-warning" />
                <span>
                  Sending a file to the wrong autocomplete address cannot be pulled back or shredded.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <AlertTriangleIcon className="mt-1 h-4 w-4 shrink-0 text-warning" />
                <span>
                  Anyone who forwards the thread passes along every attached file without your knowledge.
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
                    Standard email attachments
                  </dt>
                  <dd className="mt-0.5 text-fg-secondary">{row.email}</dd>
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
                <th className="px-5 py-3.5">Standard email attachments</th>
                <th className="px-5 py-3.5 text-accent">Gateward</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.dimension}>
                  <td className="px-5 py-3.5 font-medium text-fg">
                    {row.dimension}
                  </td>
                  <td className="px-5 py-3.5 text-fg-secondary">{row.email}</td>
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
          <Link href="/compare/cloud-drives" className="font-medium text-accent hover:underline">
            Compare Gateward vs. Google Drive &amp; Dropbox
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
        title="Pair your regular email with 6-digit code file protection"
        description="Send an email notification through Gateward. Only verified recipients unlock the encrypted files, and everything deletes on schedule."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send with Gateward" : "Get started free",
        }}
        secondaryCta={{ href: "/product/send", label: "Explore Send" }}
      />
    </div>
  );
}
