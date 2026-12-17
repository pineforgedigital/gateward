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
  buttonStyles,
  FolderLockIcon,
  InboxIcon,
  MessageSquareLockIcon,
  SendIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import {
  CUSTOM_HOSTNAME_HEADER,
  CUSTOM_ORG_ID_HEADER,
} from "@/lib/orgs/domains";
import { loadPublicFirmPortalByOrgId } from "@/lib/orgs/portal";
import { buildBrandAccentCss } from "@/lib/settings/branding";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Gateward | Private File Transfers & Client Uploads",
  description:
    "Send encrypted files, passwords, and client document requests straight from your browser. Built for private handoffs that delete themselves automatically.",
  openGraph: {
    title: "Gateward | Private File Transfers & Client Uploads",
    description:
      "Send encrypted files, passwords, and client document requests that delete themselves automatically.",
    type: "website",
  },
};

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

function renderToolBadge(icon: (typeof PRODUCT_TOOLS)[number]["icon"]) {
  if (icon === "send") {
    return (
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
        <SendIcon className="h-5 w-5" />
      </span>
    );
  }
  if (icon === "inbox") {
    return (
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sage-soft text-sage-fg">
        <InboxIcon className="h-5 w-5" />
      </span>
    );
  }
  if (icon === "rooms") {
    return (
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-info-soft text-info-fg">
        <MessageSquareLockIcon className="h-5 w-5" />
      </span>
    );
  }
  return (
    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-bronze-soft text-bronze-fg">
      <FolderLockIcon className="h-5 w-5" />
    </span>
  );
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

  return (
    <div>
      {/* Section 1: Focused Hero */}
      <MarketingHero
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
        visual={
          <div className="sm:rounded-2xl sm:border sm:border-accent/15 sm:bg-gradient-to-br sm:from-accent-soft/50 sm:via-canvas sm:to-sage-soft/40 sm:p-4">
            <HomepageHandoffMockup />
          </div>
        }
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
          {
            label: "Open Beta",
            value: "Free to get started",
          },
        ]}
      />

      {/* Section 2: Clean 4-Card Overview */}
      <MarketingSection
        tone="canvas"
        eyebrow="What you can do"
        title="Four tools for private file handoffs"
        description="Use a quick link for a single password or file, or organize an entire client exchange in one place."
      >
        <div className="grid gap-4 sm:gap-5 md:grid-cols-2">
          {PRODUCT_TOOLS.map((tool) => (
            <Link
              key={tool.href}
              href={tool.href}
              className="gw-card-lift group flex min-w-0 flex-col justify-between rounded-2xl border border-border bg-surface p-5 gw-shadow-card sm:p-6"
            >
              <div className="flex min-w-0 items-start gap-4">
                {renderToolBadge(tool.icon)}
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-semibold text-fg">
                    {tool.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-fg-secondary">
                    {tool.description}
                  </p>
                </div>
              </div>
              <div className="mt-4 inline-flex items-center gap-1.5 pl-14 text-sm font-medium text-accent">
                <span>Learn more</span>
                <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          ))}
        </div>
      </MarketingSection>

      {/* Section 3: Concise 3-Step Privacy Overview */}
      <MarketingSection
        tone="white"
        eyebrow="How privacy works"
        title="Private by design, not by promise."
        description="Your files are locked on your device before they ever touch our servers."
      >
        <div className="grid gap-4 sm:gap-5 md:grid-cols-3">
          {PRIVACY_STEPS.map((item) => (
            <div
              key={item.step}
              className="min-w-0 rounded-2xl border border-border bg-canvas p-5 sm:p-6"
            >
              <span className="inline-flex rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent">
                Step {item.step}
              </span>
              <h3 className="mt-3 font-display text-lg font-semibold text-fg">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {item.description}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-fg-secondary">
            Want to check the technical details?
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

      {/* Section 4: Short Closing CTA */}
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
