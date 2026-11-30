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
  CheckIcon,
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
  title: "Gateward — Send and Collect Sensitive Client Files Privately",
  description:
    "Lock files, secrets, and client intake documents inside your browser before upload. Clients open or submit in seconds with zero account signup, and everything auto-deletes on schedule.",
  openGraph: {
    title: "Gateward — Send and Collect Sensitive Client Files Privately",
    description:
      "Browser-encrypted file handoffs, zero-login client dropboxes, two-way exchange rooms, and private client matters built on native Web Crypto.",
    type: "website",
  },
};

const PRODUCT_PILLARS = [
  {
    href: "/product/send",
    title: "Send files & secrets",
    description:
      "Share encrypted magic links or Split-Key Email handoffs unlocked with a 6-digit verification code. Includes local image redaction, watermarked previews, bulk client dispatch, and signed delivery confirmations.",
    highlights: [
      "Split-Key Email + 6-digit verification code",
      "In-browser redaction & EXIF stripping",
      "Auto-delete after viewing or 1h–7d timer",
    ],
    icon: "send" as const,
  },
  {
    href: "/product/dropboxes",
    title: "Client dropboxes",
    description:
      "Collect tax packages, IDs, and diligence scans through zero-login /u/[id] upload links branded for your firm — complete with named document checklists and instant phone QR scanning.",
    highlights: [
      "Checklist document slots with review & replacements",
      "Local QR phone-to-browser camera scanning",
      "Team approval quorums & custom domains",
    ],
    icon: "inbox" as const,
  },
  {
    href: "/product/rooms",
    title: "Exchange rooms",
    description:
      "Open a temporary, two-way encrypted workspace where you and a client exchange files and messages back and forth without setting up accounts or shared cloud drives.",
    highlights: [
      "Bi-directional encrypted notes and large files",
      "Optional shared passcode with 5-strike burn",
      "Verified deletion certificate when closed",
    ],
    icon: "rooms" as const,
  },
  {
    href: "/product/matters",
    title: "Client matters",
    description:
      "Group transfers, file requests, and rooms under private encrypted client folders with reusable templates, org-wide security rules, one-click Close & Burn, and auditor compliance packs.",
    highlights: [
      "Templates & organization security enforcement",
      "One-click Close & Burn across every item",
      "Offline-verifiable Auditor Compliance Packs",
    ],
    icon: "matters" as const,
  },
] as const;

function renderPillarIcon(icon: (typeof PRODUCT_PILLARS)[number]["icon"]) {
  if (icon === "send") return <SendIcon className="h-5 w-5 text-accent" />;
  if (icon === "inbox") return <InboxIcon className="h-5 w-5 text-accent" />;
  if (icon === "rooms") {
    return <MessageSquareLockIcon className="h-5 w-5 text-accent" />;
  }
  return <FolderLockIcon className="h-5 w-5 text-accent" />;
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
        eyebrow="Private client handoffs & intake"
        title="Send and collect sensitive client files — without portals, passwords, or lingering copies."
        description="Lock documents, credentials, and intake checklists inside your browser before anything is uploaded. Clients open or upload in seconds with zero account signup, and every file automatically deletes on schedule."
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
            label: "Where encryption runs",
            value: "Strictly inside your browser",
          },
          {
            label: "Client experience",
            value: "Zero sign-ups or app installs",
          },
          {
            label: "Auto-delete lifecycle",
            value: "1 open or 1 hour to 7 days max",
          },
          {
            label: "Audit & retention proof",
            value: "Signed deletion certificates",
          },
        ]}
      />

      {/* Band 2: 4-Pillar Product Showcase */}
      <MarketingSection
        tone="canvas"
        eyebrow="The Gateward workspace"
        title="Four focused workflows for client-facing teams"
        description="Use only what you need for each client handoff — outbound links, inbound document checklists, two-way exchange rooms, or organized matter folders."
      >
        <div className="grid gap-6 md:grid-cols-2">
          {PRODUCT_PILLARS.map((pillar) => (
            <Link
              key={pillar.href}
              href={pillar.href}
              className="group flex flex-col justify-between rounded-2xl border border-border bg-surface p-7 gw-shadow-card transition-all hover:border-accent/50 hover:gw-shadow-elevated"
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft">
                    {renderPillarIcon(pillar.icon)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-accent transition-transform group-hover:translate-x-0.5">
                    <span>Explore</span>
                    <ArrowRightIcon className="h-3.5 w-3.5" />
                  </span>
                </div>

                <h3 className="mt-5 font-display text-xl font-semibold tracking-tight text-fg">
                  {pillar.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
                  {pillar.description}
                </p>
              </div>

              <ul className="mt-6 space-y-2 border-t border-border pt-5 text-xs text-fg-secondary">
                {pillar.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </Link>
          ))}
        </div>
      </MarketingSection>

      {/* Band 3: Dual-Audience Trust Section */}
      <MarketingSection
        tone="white"
        eyebrow="Radical honesty & verifiable proof"
        title="Simple enough for every client. Verifiable by any auditor."
        description="Gateward removes security theater for non-technical clients while letting security and compliance reviewers verify every cryptographic guarantee."
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col justify-between rounded-2xl border border-border bg-canvas p-7">
            <div>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-accent gw-shadow-card">
                <ShieldIcon className="h-5 w-5" />
              </span>
              <p className="mt-5 text-xs font-medium text-accent">
                Plain-English privacy guarantee
              </p>
              <h3 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-fg">
                Built so we can&apos;t peek — even if asked
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
                Your browser locks every file, filename, and secret note before
                upload. Our servers only hold scrambled blocks until the timer
                expires or you hit delete — then issue a signed deletion
                certificate confirming the data is gone.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-5">
              <Link
                href="/how-it-works"
                className={buttonStyles({ variant: "primary", size: "md" })}
              >
                <span>See how Gateward works</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/solutions"
                className={buttonStyles({ variant: "secondary", size: "md" })}
              >
                Browse team solutions
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-7 gw-shadow-card">
            <div>
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <CodeIcon className="h-5 w-5" />
              </span>
              <p className="mt-5 text-xs font-medium text-accent">
                Cryptographic verification
              </p>
              <h3 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-fg">
                Don&apos;t take zero-knowledge claims on faith — verify live
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
                Inspect native Web Crypto AES-256-GCM 5 MiB chunk framing,
                trigger AEAD tamper detection, split GF(256) Shamir shares, and
                verify Ed25519 shredding receipts and SHA-256 audit chains
                directly in your browser.
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-5">
              <Link
                href="/verify"
                className={buttonStyles({ variant: "primary", size: "md" })}
              >
                Launch Live Verify Lab
              </Link>
              <Link
                href="/security"
                className={buttonStyles({ variant: "secondary", size: "md" })}
              >
                Security architecture
              </Link>
            </div>
          </div>
        </div>
      </MarketingSection>

      {/* Band 4: Closing CTA Band */}
      <MarketingCtaBand
        title="Start sending client files safely in under a minute"
        description="Core zero-knowledge protection — including passkey unlock, Split-Key Email, Exchange Rooms, and signed deletion certificates — is built into every account."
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
