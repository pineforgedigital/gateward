import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalShell } from "@/components/branding/PortalShell";
import { FirmPortalHome } from "@/components/portal/FirmPortalHome";
import { LiveZeroKnowledgeDemo } from "@/components/public/marketing/LiveZeroKnowledgeDemo";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { HomepageHandoffMockup } from "@/components/public/marketing/ProductMockups";
import { WorkflowShowcaseTabs } from "@/components/public/marketing/WorkflowShowcaseTabs";
import {
  ArrowRightIcon,
  buttonStyles,
  CodeIcon,
  FolderLockIcon,
  InboxIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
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
  title: "Gateward | Encrypted File & Secret Sharing in Your Browser",
  description:
    "Lock passwords, private files, and client intake documents inside your browser before upload. Recipients open or submit in seconds with zero account signup, and everything auto-deletes on schedule.",
  openGraph: {
    title: "Gateward | Encrypted File & Secret Sharing in Your Browser",
    description:
      "Browser-encrypted file transfers, zero-login File Requests, two-way Client Rooms, and private Client Folders.",
    type: "website",
  },
};

const PRODUCT_PILLARS = [
  {
    href: "/product/send",
    title: "Send files & secrets",
    description:
      "Share encrypted magic links or 6-digit email verification transfers. Includes local image redaction, watermarked previews, bulk client dispatch, and Sign-Off Receipts.",
    highlights: [
      "Split-key link + 6-digit email verification",
      "In-browser redaction & EXIF stripping",
      "Delete after viewing or 1h–30d timer",
    ],
    icon: "send" as const,
  },
  {
    href: "/product/dropboxes",
    title: "File Requests",
    description:
      "Collect tax packages, IDs, and diligence scans through zero-login /u/[id] upload links branded for your firm, complete with named document checklists and instant phone QR scanning.",
    highlights: [
      "Checklist document slots with review & replacements",
      "Local QR phone-to-browser camera scanning",
      "Team Approval & custom domains",
    ],
    icon: "inbox" as const,
  },
  {
    href: "/product/rooms",
    title: "Client Rooms",
    description:
      "Open a temporary, two-way encrypted workspace where you and a client exchange files and messages back and forth without setting up accounts or shared cloud drives.",
    highlights: [
      "Bi-directional encrypted notes and large files",
      "Optional shared passcode with 5-strike lock",
      "Verified deletion certificate when closed",
    ],
    icon: "rooms" as const,
  },
  {
    href: "/product/matters",
    title: "Client Folders",
    description:
      "Group transfers, File Requests, and Client Rooms under private encrypted Client Folders with reusable templates, org-wide security rules, one-click Close & burn, and auditor compliance packs.",
    highlights: [
      "Templates & organization security enforcement",
      "One-click Close & burn across every item",
      "Offline-verifiable Auditor Compliance Packs",
    ],
    icon: "matters" as const,
  },
] as const;

function renderPillarBadge(icon: (typeof PRODUCT_PILLARS)[number]["icon"]) {
  if (icon === "send") {
    return (
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
        <SendIcon className="h-5 w-5" />
      </span>
    );
  }
  if (icon === "inbox") {
    return (
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sage-soft text-sage-fg">
        <InboxIcon className="h-5 w-5" />
      </span>
    );
  }
  if (icon === "rooms") {
    return (
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-info-soft text-info-fg">
        <MessageSquareLockIcon className="h-5 w-5" />
      </span>
    );
  }
  return (
    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-bronze-soft text-bronze-fg">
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
      {/* Band 1: Split Crisp White Hero */}
      <MarketingHero
        eyebrow="Private client transfers & intake"
        title="Share sensitive files, passwords, and client documents without lingering copies."
        description="Lock files, passwords, bank details, and client checklists inside your browser before anything is uploaded. Recipients open or upload in seconds with zero account signup, and everything auto-deletes on schedule."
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
            label: "Where encryption runs",
            value: "Strictly inside your browser",
          },
          {
            label: "Recipient experience",
            value: "Zero sign-ups or app installs",
          },
          {
            label: "Auto-delete lifecycle",
            value: "1 open, or 1h–7d (Free) / 30d (Pro)",
          },
          {
            label: "Audit & retention proof",
            value: "Signed deletion certificates",
          },
        ]}
      />

      {/* Band 2: Interactive 4-Pillar Workflow Showcase */}
      <MarketingSection
        tone="canvas"
        eyebrow="The Gateward workspace"
        title="One workspace for everyday sharing and client workflows"
        description="Use only what you need: quick encrypted links for passwords or private files, guided File Requests, two-way Client Rooms, or organized Client Folders."
      >
        <div className="mb-6 grid gap-4 sm:mb-8 md:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-border border-t-2 border-t-accent bg-surface p-4 gw-shadow-card sm:p-6">
            <p className="text-xs font-semibold text-accent">
              Everyday personal sharing
            </p>
            <h3 className="mt-1.5 font-display text-lg font-semibold text-fg">
              Send passwords, bank details, and private files cleanly
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
              Skip leaving logins or tax PDFs in text messages and email
              history. Create a burn-after-viewing link or 24-hour transfer in
              seconds with zero recipient signup.
            </p>
          </div>
          <div className="min-w-0 rounded-2xl border border-border border-t-2 border-t-sage bg-surface p-4 gw-shadow-card sm:p-6">
            <p className="text-xs font-semibold text-sage-fg">
              Clients &amp; teams
            </p>
            <h3 className="mt-1.5 font-display text-lg font-semibold text-fg">
              Collect checklists and run private client exchanges
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
              Send branded File Requests with document slots and phone QR
              scanning, collaborate in two-way Client Rooms, and close Client
              Folders with verifiable deletion receipts.
            </p>
          </div>
        </div>

        <WorkflowShowcaseTabs />

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PRODUCT_PILLARS.map((pillar) => (
            <Link
              key={pillar.href}
              href={pillar.href}
              className="gw-card-lift group flex min-w-0 items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 gw-shadow-card"
            >
              <div className="flex min-w-0 items-start gap-3">
                {renderPillarBadge(pillar.icon)}
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-semibold text-fg">
                    {pillar.title}
                  </h3>
                  <p className="mt-0.5 text-xs leading-snug text-muted">
                    {pillar.highlights[0]}
                  </p>
                </div>
              </div>
              <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" />
            </Link>
          ))}
        </div>
      </MarketingSection>

      {/* Band 3: Live Browser-Only Zero-Knowledge Demo */}
      <MarketingSection
        tone="white"
        eyebrow="Interactive proof"
        title="See what our servers actually receive, live in your browser"
        description="Edit the sample filename or secret note below. Your browser encrypts it locally with native Web Crypto AES-256-GCM while keeping the unlock key strictly inside the #fragment."
      >
        <LiveZeroKnowledgeDemo />
      </MarketingSection>

      {/* Band 4: Dual-Audience Trust Section */}
      <MarketingSection
        tone="canvas"
        eyebrow="Privacy & verification"
        title="Simple for everyday recipients. Verifiable for security teams."
        description="Gateward keeps the surface calm and plain for non-technical recipients while letting security and compliance reviewers verify every cryptographic guarantee."
      >
        <div className="grid gap-5 lg:grid-cols-2 lg:gap-6">
          <div className="gw-card-lift flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 gw-shadow-card sm:p-7">
            <div>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sage-soft text-sage-fg">
                <ShieldIcon className="h-5 w-5" />
              </span>
              <p className="mt-4 text-xs font-semibold text-sage-fg sm:mt-5">
                Plain-English privacy guarantee
              </p>
              <h3 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-fg">
                Built so we can&apos;t peek, even if asked
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
                Your browser locks every file, filename, and secret note before
                upload. Our servers only hold scrambled blocks until the timer
                expires or you hit delete, then issue a signed deletion
                certificate confirming the data is gone.
              </p>
            </div>

            <div className="mt-6 flex flex-col gap-2.5 border-t border-border pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <Link
                href="/how-it-works"
                className={`${buttonStyles({ variant: "primary", size: "md" })} w-full justify-center sm:w-auto`}
              >
                <span>See how Gateward works</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/compare"
                className={`${buttonStyles({ variant: "secondary", size: "md" })} w-full justify-center sm:w-auto`}
              >
                Compare alternatives
              </Link>
            </div>
          </div>

          <div className="gw-card-lift flex flex-col justify-between rounded-2xl border border-border bg-surface p-5 gw-shadow-card sm:p-7">
            <div>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-bronze-soft text-bronze-fg">
                <CodeIcon className="h-5 w-5" />
              </span>
              <p className="mt-4 text-xs font-semibold text-bronze-fg sm:mt-5">
                Cryptographic verification
              </p>
              <h3 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-fg">
                Don&apos;t take zero-knowledge claims on faith. Verify live.
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
                Inspect browser-side encryption live, trigger tamper detection,
                test multi-member Team Approval recovery splits, and verify
                tamper-evident deletion receipts directly in your browser.
              </p>
            </div>

            <div className="mt-6 flex flex-col gap-2.5 border-t border-border pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <Link
                href="/verify"
                className={`${buttonStyles({ variant: "primary", size: "md" })} w-full justify-center sm:w-auto`}
              >
                Open Verification Tools
              </Link>
              <Link
                href="/security"
                className={`${buttonStyles({ variant: "secondary", size: "md" })} w-full justify-center sm:w-auto`}
              >
                Security architecture
              </Link>
            </div>
          </div>
        </div>
      </MarketingSection>

      {/* Band 5: Closing CTA Band */}
      <MarketingCtaBand
        title="Send your first encrypted link in under a minute"
        description="Core zero-knowledge protection, including passkey unlock, 6-digit email verification, Client Rooms, and signed deletion certificates, is built into every account."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send a transfer" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how it works",
        }}
        tertiaryCta={{
          href: "/pricing",
          label: "Compare plans",
        }}
      />
    </div>
  );
}
