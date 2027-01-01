import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  ChecklistReviewMockup,
  DropboxMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  BuildingIcon,
  CheckCircleIcon,
  EyeIcon,
  FileCheckIcon,
  InboxIcon,
  SendIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/solutions/accounting",
  title: "CPA, Tax & Bookkeeping Firms | Gateward Solutions",
  description:
    "Collect W-9s, K-1s, and tax packages through branded checklists with phone camera uploads, bulk tax-season dispatch, and automatic expiration.",
  ogDescription:
    "Higher client completion rates without forgotten portal passwords.",
});

const ACCOUNTING_WORKFLOWS = [
  {
    icon: InboxIcon,
    title: "Checklist document slots",
    description:
      "Spell out W-2s, 1099s, K-1s, and photo IDs as named slots. Clients upload into the exact bucket and see live Approve or Replacement guidance.",
  },
  {
    icon: FileCheckIcon,
    title: "Phone QR paper scanning",
    description:
      "Older or non-technical clients don't need a flatbed scanner. They click Scan with phone, snap paper forms, crop edges cleanly, and submit.",
  },
  {
    icon: SendIcon,
    title: "Tax-season bulk dispatch",
    description:
      "Import a client list via CSV to generate independent, private encrypted delivery or intake invite links in one batch.",
  },
  {
    icon: EyeIcon,
    title: "Watermarked draft review",
    description:
      "Share draft returns with safe watermarked in-browser previews and require signed delivery confirmation when sending final returns.",
  },
  {
    icon: BuildingIcon,
    title: "Branded firm portals",
    description:
      "Host a neutral directory of open intake links on your firm's own domain (such as docs.yourfirm.com) with your logo and brand color.",
  },
  {
    icon: CheckCircleIcon,
    title: "Automatic seasonal cleanup",
    description:
      "Every transfer expires automatically in 1 hour up to 7 days on Free (or 30 days on Pro & Team), reducing stale liability across thousands of client tax documents.",
  },
] as const;

export default async function AccountingSolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Solutions", href: "/solutions" },
          { label: "CPA & Tax Firms" },
        ]}
        eyebrow="Solutions · CPA, Tax & Bookkeeping"
        title="Collect tax documents in seconds without client portal passwords."
        description="Stop resetting portal logins all March and April. Give clients a branded upload checklist that works on any browser or phone, locked directly to your firm's keys."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Create client checklist" : "Get started free",
        }}
        secondaryCta={{
          href: "/compare/client-portals",
          label: "Compare with client portals",
        }}
        visual={<DropboxMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Built for busy tax seasons"
        title="Faster document collection with lower security exposure"
        description="Save reusable tax-intake templates once, enforce team retention limits across staff, and track every checklist in one view."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
          {ACCOUNTING_WORKFLOWS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className={`p-6 transition-colors hover:bg-canvas/70 ${
                  idx < 4 ? "sm:border-b sm:border-border" : ""
                } ${idx < 3 ? "lg:border-b" : "lg:border-b-0"} ${
                  idx % 2 === 0 ? "sm:border-r sm:border-border lg:border-r-0" : ""
                } ${idx % 3 !== 2 ? "lg:border-r lg:border-border" : ""}`}
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft/75 text-accent">
                  <Icon className="h-4 w-4" />
                </span>
                <h3 className="mt-4 font-display text-base font-semibold tracking-[-0.015em] text-fg">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Client-friendly & partner-safe"
          title="No blurry scans trapping clients out of their own upload link"
          description="When a client uploads an unreadable W-2, click Request replacement with a short tip. Gateward opens only that slot back up cleanly without counting against maximum submission limits."
          bullets={[
            "Re-uploads work seamlessly when replacement files are requested",
            "Group every return, intake packet, and Client Room under a private Client Folder",
            "Revoking a seasonal contractor immediately prevents decryption on new client drops",
            "Safe in-browser preview lets preparers check PDFs without cluttering Downloads",
          ]}
          visual={<ChecklistReviewMockup />}
          cta={{
            href: "/product/dropboxes",
            label: "Explore File Requests in detail",
          }}
        />
        <div className="mt-8 text-xs text-muted">
          Looking to compare with email or permanent archives? Read{" "}
          <Link
            href="/compare/client-portals"
            className="text-accent underline"
          >
            Gateward vs. Traditional Client Portals
          </Link>{" "}
          or{" "}
          <Link href="/product/send" className="text-accent underline">
            Bulk Client Dispatch
          </Link>
          .
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Spend tax season advising clients, not resetting passwords"
        description="Launch your first zero-login tax checklist free in under a minute."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Open File Requests" : "Get started free",
        }}
        secondaryCta={{
          href: "/solutions",
          label: "All industry solutions",
        }}
        tertiaryCta={{
          href: "/pricing",
          label: "View pricing",
        }}
      />
    </div>
  );
}
