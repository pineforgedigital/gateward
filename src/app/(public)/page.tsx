import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalShell } from "@/components/branding/PortalShell";
import { FirmPortalHome } from "@/components/portal/FirmPortalHome";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { HomepageHandoffMockup } from "@/components/public/marketing/ProductMockups";
import {
  ArrowRightIcon,
  BuildingIcon,
  buttonStyles,
  CodeIcon,
  FolderLockIcon,
  InboxIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import {
  CUSTOM_HOSTNAME_HEADER,
  CUSTOM_ORG_ID_HEADER,
} from "@/lib/orgs/domains";
import { loadPublicFirmPortalByOrgId } from "@/lib/orgs/portal";
import { buildBrandAccentCss } from "@/lib/settings/branding";
import { buildHomepageJsonLd, buildPublicMetadata } from "@/lib/seo/metadata";
import { resolveCanonicalOrigin } from "@/lib/seo/origin";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const hdrs = await headers();
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);
  if (customOrgId) {
    const portal = await loadPublicFirmPortalByOrgId(customOrgId);
    return {
      title: portal
        ? `${portal.branding.orgName ?? portal.orgName} | Private File Portal`
        : "Private File Portal",
      description: "Encrypted client file upload portal.",
      robots: { index: false, follow: false },
    };
  }

  return buildPublicMetadata({
    path: "/",
    title: "Gateward | Private File Transfers & Client Uploads",
    description:
      "Send encrypted files, passwords, and client document requests straight from your browser. Built for private handoffs that delete themselves automatically.",
    ogDescription:
      "Send encrypted files, passwords, and client document requests that delete themselves automatically.",
  });
}

const PRODUCT_TOOLS = [
  {
    href: "/product/send",
    title: "Send files & secrets",
    description:
      "Share files, passwords, or private notes with a protected link or 6-digit email code. Set each transfer to delete after one view or on a timer.",
    icon: "send" as const,
  },
  {
    href: "/product/dropboxes",
    title: "File Requests",
    description:
      "Collect tax forms, IDs, and client documents through a simple upload checklist. Clients can upload straight from their computer or phone camera.",
    icon: "inbox" as const,
  },
  {
    href: "/product/rooms",
    title: "Client Rooms",
    description:
      "Open a temporary two-way space to trade notes and files back and forth, then close it and remove everything together.",
    icon: "rooms" as const,
  },
  {
    href: "/product/matters",
    title: "Client Folders",
    description:
      "Group a client's transfers, requests, and rooms inside one private folder so you can manage and close an engagement cleanly.",
    icon: "matters" as const,
  },
] as const;

const PRIVACY_STEPS = [
  {
    step: "01",
    title: "Locked before upload",
    description:
      "Files, filenames, and notes are encrypted locally inside your browser before a single byte leaves your device.",
  },
  {
    step: "02",
    title: "Shared with control",
    description:
      "Send a private link, add a 6-digit email code or PIN, or collect documents into an organized checklist.",
  },
  {
    step: "03",
    title: "Deleted on schedule",
    description:
      "Once viewed or expired, the encrypted data is permanently removed so sensitive copies don't linger.",
  },
] as const;

const INDUSTRY_LINKS = [
  {
    href: "/solutions/accounting",
    label: "CPA & Tax Firms",
    detail: "Tax checklists, phone QR scans & bulk seasonal dispatch.",
    icon: "accounting" as const,
  },
  {
    href: "/solutions/legal",
    label: "Law Firms & Legal",
    detail: "Private Client Folders, sign-offs & clean closing burns.",
    icon: "legal" as const,
  },
  {
    href: "/solutions/agencies",
    label: "Agencies & MSPs",
    detail: "Passwords, API keys & deliverables with auto-deletion.",
    icon: "agencies" as const,
  },
  {
    href: "/solutions/it-security",
    label: "IT & Security Teams",
    detail: "Custom S3/R2 storage, Team Approval & signed receipts.",
    icon: "security" as const,
  },
] as const;

function renderToolBadge(icon: (typeof PRODUCT_TOOLS)[number]["icon"]) {
  const Icon =
    icon === "send"
      ? SendIcon
      : icon === "inbox"
        ? InboxIcon
        : icon === "rooms"
          ? MessageSquareLockIcon
          : FolderLockIcon;
  return (
    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft text-accent transition-colors group-hover:border-accent group-hover:bg-accent group-hover:text-accent-fg">
      <Icon className="h-5 w-5" />
    </span>
  );
}

function renderIndustryIcon(icon: (typeof INDUSTRY_LINKS)[number]["icon"]) {
  const Icon =
    icon === "accounting"
      ? BuildingIcon
      : icon === "legal"
        ? FolderLockIcon
        : icon === "agencies"
          ? CodeIcon
          : ShieldIcon;
  return <Icon className="h-4 w-4" />;
}

export default async function HomePage() {
  const hdrs = await headers();
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);
  if (customOrgId) {
    const portal = await loadPublicFirmPortalByOrgId(customOrgId);
    if (!portal) {
      notFound();
    }
    const nonce = hdrs.get("x-nonce") ?? undefined;
    const customHostname = hdrs.get(CUSTOM_HOSTNAME_HEADER);
    const accentCss = buildBrandAccentCss(portal.branding.brandAccentHex);

    return (
      <PortalShell
        branding={portal.branding}
        brandAccentCss={accentCss}
        nonce={nonce}
        badgeLabel="Firm Portal"
        badgeKey="portal"
        customHostname={customHostname ?? portal.verifiedHostname}
      >
        <FirmPortalHome portal={portal} holdingMode={!portal.portalEnabled} />
      </PortalShell>
    );
  }

  const session = await getCurrentSession();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const jsonLd = buildHomepageJsonLd(resolveCanonicalOrigin());

  return (
    <div>
      <script type="application/ld+json" nonce={nonce}>
        {jsonLd}
      </script>
      {/* Section 1: Focused Hero */}
      <MarketingHero
        eyebrow="Zero-knowledge encrypted transfers"
        title="Encrypted file sharing that disappears when you're done."
        description="Lock files, passwords, and client documents right in your browser before upload. Share a private link or request documents back, and everything deletes automatically on schedule."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how it works",
        }}
        visual={<HomepageHandoffMockup />}
        trustBar={[
          {
            label: "Browser-side encryption",
            value: "Locked before upload",
          },
          {
            label: "Private by default",
            value: "We never see your files",
          },
          {
            label: "Auto-expiring links",
            value: "Deletes on your schedule",
          },
          isFreeOpenBetaEnabled()
            ? {
                label: "Open Beta",
                value: "Free to get started",
              }
            : {
                label: "Zero-knowledge",
                value: "No account for clients",
              },
        ]}
      />

      {/* Section 2: 2x2 Architectural Hairline Grid */}
      <MarketingSection
        tone="canvas"
        eyebrow="What you can do"
        title="Four tools for private file handoffs"
        description="Use a quick link for a single password or file, or organize an entire client exchange in one place."
      >
        <div className="grid overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card md:grid-cols-2">
          {PRODUCT_TOOLS.map((tool, idx) => (
            <Link
              key={tool.href}
              href={tool.href}
              className={`group flex min-w-0 flex-col justify-between p-6 transition-colors hover:bg-canvas/70 sm:p-8 ${
                idx < 3 ? "border-b border-border" : ""
              } ${idx < 2 ? "md:border-b" : "md:border-b-0"} ${
                idx % 2 === 0 ? "md:border-r md:border-border" : ""
              }`}
            >
              <div className="flex min-w-0 items-start gap-4">
                {renderToolBadge(tool.icon)}
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg">
                    {tool.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-fg-secondary">
                    {tool.description}
                  </p>
                </div>
              </div>
              <div className="mt-5 inline-flex items-center gap-1.5 pl-14 text-sm font-medium text-accent">
                <span>Learn more</span>
                <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          ))}
        </div>
      </MarketingSection>

      {/* Section 3: Concise 3-Step Hairline Pipeline */}
      <MarketingSection
        tone="white"
        eyebrow="How privacy works"
        title="Private by design, not by promise."
        description="Your files are locked on your device before they ever touch our servers."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card md:grid-cols-3 md:divide-x md:divide-y-0">
          {PRIVACY_STEPS.map((item) => (
            <div key={item.step} className="min-w-0 p-6 sm:p-7">
              <span className="inline-flex items-center rounded-md border border-accent/20 bg-accent-soft px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-accent">
                {item.step}
              </span>
              <h3 className="mt-4 font-display text-lg font-semibold tracking-[-0.015em] text-fg">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {item.description}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 rounded-xl border border-border bg-canvas px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-fg-secondary">
            Want to inspect the cryptography and live interactive proof?
          </p>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            <Link
              href="/security"
              className={`${buttonStyles({ variant: "secondary", size: "sm" })} w-full justify-center sm:w-auto`}
            >
              Read security architecture
            </Link>
            <Link
              href="/verify"
              className={`${buttonStyles({ variant: "ghost", size: "sm" })} w-full justify-center sm:w-auto`}
            >
              <span>Verify encryption live</span>
              <ArrowRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </MarketingSection>

      {/* Section 4: Compact Industry & Comparison Strip */}
      <MarketingSection
        tone="canvas"
        eyebrow="Built for teams & everyday use"
        title="Ready for client-facing workflows"
        description="Explore dedicated guides for your industry or compare Gateward directly with email, cloud drives, and client portals."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
          {INDUSTRY_LINKS.map((item, idx) => (
            <Link
              key={item.href}
              href={item.href}
              className={`group flex flex-col justify-between p-5 transition-colors hover:bg-canvas/70 sm:p-6 ${
                idx < 2 ? "sm:border-b sm:border-border lg:border-b-0" : ""
              } ${idx % 2 === 0 ? "sm:border-r sm:border-border" : ""}`}
            >
              <div>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft/75 text-accent transition-colors group-hover:border-accent group-hover:bg-accent group-hover:text-accent-fg">
                  {renderIndustryIcon(item.icon)}
                </span>
                <h3 className="mt-4 font-display text-sm font-semibold text-fg">
                  {item.label}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-fg-secondary">
                  {item.detail}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-accent">
                <span>View guide</span>
                <ArrowRightIcon className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>Switching from email attachments, shared drives, or password portals?</span>
          <Link
            href="/compare"
            className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
          >
            <span>Compare Gateward side by side</span>
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
        </div>
      </MarketingSection>

      {/* Section 5: Pure-Light Closing CTA */}
      <MarketingCtaBand
        title="Ready to send your first private link?"
        description="Create a free account in under a minute. No credit card needed."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send a transfer" : "Get started free",
        }}
        secondaryCta={{
          href: "/pricing",
          label: "See pricing",
        }}
      />
    </div>
  );
}
