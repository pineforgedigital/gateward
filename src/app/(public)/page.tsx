import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalShell } from "@/components/branding/PortalShell";
import { FirmPortalHome } from "@/components/portal/FirmPortalHome";
import { ArchitectureDiagram } from "@/components/public/ArchitectureDiagram";
import {
  BuildingIcon,
  buttonStyles,
  CheckIcon,
  CodeIcon,
  FileCheckIcon,
  FingerprintIcon,
  FolderLockIcon,
  InboxIcon,
  KeyIcon,
  LockIcon,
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

const FEATURED_WORKFLOWS = [
  {
    title: "Split-Key Email & Magic Links",
    description:
      "Send sensitive documents or credentials with zero risk of inbox scraping. Recipients verify cleanly without registering an account.",
    bullets: [
      "Two-Key Turn email links isolate #KeyA in URLs and KeyB behind a 6-digit OTP",
      "15-second Undo-Send buffer before external dispatch",
      "Optional 2FA PIN with 5-strike automatic burn lockout",
    ],
    icon: "send" as const,
  },
  {
    title: "Client Dropboxes & Exchange Rooms",
    description:
      "Collect client tax scans, IDs, or legal diligence packages through branded portals — or open a multi-turn encrypted Exchange Room.",
    bullets: [
      "Accountless /u/[id] intake links with custom questions and multi-file bundles",
      "Bi-directional /r/[id] rooms for host and client notes plus 5 MiB streamed files",
      "Zero-disk RAM & OPFS Web Worker preview for PDFs and scans",
    ],
    icon: "inbox" as const,
  },
  {
    title: "Ed25519 Receipts & Org Governance",
    description:
      "Give compliance and security leads cryptographic certainty over every access, policy change, and storage purge.",
    bullets: [
      "Ed25519 signed delivery and shredding receipts verifiable offline",
      "SHA-256 hash-chained user and organization audit trails",
      "Workspace policy guardrails enforcing mandatory PINs, Burn After View, and TTL caps",
    ],
    icon: "audit" as const,
  },
] as const;

const CAPABILITY_STRIP = [
  {
    title: "BYOS S3 & Cloudflare R2",
    description:
      "Route encrypted ciphertext directly to your own AES-GCM wrapped storage bucket.",
    icon: "storage" as const,
  },
  {
    title: "Verified Custom Domains",
    description:
      "Serve branded /u/[id] client portals on TXT-verified firm hostnames with tenant isolation.",
    icon: "org" as const,
  },
  {
    title: "Passkey PRF Vault Unlock",
    description:
      "Unwrap your X25519 identity key and private labels in one tap via Touch ID or Windows Hello.",
    icon: "fingerprint" as const,
  },
  {
    title: "M-of-N Shamir Quorum",
    description:
      "Split high-risk team decryption across M-of-N GF(256) shares requiring partner approvals.",
    icon: "key" as const,
  },
  {
    title: "Zero-CAPTCHA Web Crypto PoW",
    description:
      "Block automated abuse silently using off-thread SHA-256 Proof-of-Work challenges.",
    icon: "shield" as const,
  },
  {
    title: "API Keys, Webhooks & CLI",
    description:
      "Automate zero-knowledge sends and drops with scoped keys, HMAC webhooks, and gateward CLI.",
    icon: "code" as const,
  },
] as const;

function renderWorkflowIcon(icon: "send" | "inbox" | "audit") {
  if (icon === "send") return <SendIcon className="h-5 w-5 text-accent" />;
  if (icon === "inbox") return <InboxIcon className="h-5 w-5 text-accent" />;
  return <FileCheckIcon className="h-5 w-5 text-accent" />;
}

function renderStripIcon(
  icon: "storage" | "org" | "fingerprint" | "key" | "shield" | "code",
) {
  if (icon === "storage") {
    return <FolderLockIcon className="h-4 w-4 text-accent" />;
  }
  if (icon === "org") return <BuildingIcon className="h-4 w-4 text-accent" />;
  if (icon === "fingerprint") {
    return <FingerprintIcon className="h-4 w-4 text-accent" />;
  }
  if (icon === "key") return <KeyIcon className="h-4 w-4 text-accent" />;
  if (icon === "shield") return <ShieldIcon className="h-4 w-4 text-accent" />;
  return <CodeIcon className="h-4 w-4 text-accent" />;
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
        customHostname={customHostname ?? portal.verifiedHostname}
      >
        <FirmPortalHome portal={portal} holdingMode={!portal.portalEnabled} />
      </PortalShell>
    );
  }

  const session = await getCurrentSession();

  return (
    <div>
      {/* Band 1: Full-Bleed Crisp White Split Hero */}
      <section className="border-b border-border/80 bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Column: Core Copy & 2 Primary CTAs */}
            <div className="lg:col-span-7">
              <p className="text-sm font-medium text-accent">
                Zero-knowledge client transfers
              </p>
              <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-fg sm:text-5xl sm:leading-[1.12]">
                Encrypted file &amp; secret delivery built for client trust.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-fg-secondary">
                Share tax packages, legal diligence, and credentials encrypted
                end-to-end inside your browser with native AES-256-GCM. Clients
                exchange files with zero account signup while every payload
                auto-shreds on schedule.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href={session ? "/app" : "/signup"}
                  className={buttonStyles({ variant: "primary", size: "lg" })}
                >
                  {session ? "Open Workspace" : "Start free"}
                </Link>
                <Link
                  href="/verify"
                  className={buttonStyles({ variant: "secondary", size: "lg" })}
                >
                  Verify crypto live
                </Link>
              </div>
            </div>

            {/* Right Column: Crisp Static Product UI Preview Card */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-elevated">
                <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
                  <div className="min-w-0">
                    <p className="font-display text-base font-semibold text-fg">
                      Q4 Tax Package
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      4 files · 18.4 MB · Client intake ready
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 text-[11px] font-medium text-success-fg">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-success"
                    />
                    <span>AES-256-GCM · Browser encrypted</span>
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-subtle px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2 text-xs text-fg-secondary">
                      <KeyIcon className="h-3.5 w-3.5 text-accent" />
                      <span>Delivery channel</span>
                    </span>
                    <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
                      Split-Key Email + 6-digit OTP
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-subtle px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2 text-xs text-fg-secondary">
                      <LockIcon className="h-3.5 w-3.5 text-warning" />
                      <span>Ephemeral retention</span>
                    </span>
                    <span className="text-xs font-medium text-fg">
                      Auto-shreds in 23h 48m
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-subtle px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2 text-xs text-fg-secondary">
                      <FileCheckIcon className="h-3.5 w-3.5 text-success" />
                      <span>Cryptographic proof</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg">
                      <CheckIcon className="h-3.5 w-3.5 text-success" />
                      <span>Ed25519 Receipt</span>
                    </span>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-border pt-3.5 text-[11px] text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquareLockIcon className="h-3.5 w-3.5 text-accent" />
                    <span>Zero server plaintext · #fragment key isolation</span>
                  </span>
                  <span className="font-mono text-fg-secondary">v2</span>
                </div>
              </div>
            </div>
          </div>

          {/* Borderless Horizontal Trust Bar */}
          <dl className="mt-14 grid gap-6 border-t border-border pt-8 sm:grid-cols-2 lg:grid-cols-4 sm:gap-0 sm:divide-x sm:divide-border">
            <div className="sm:pr-6">
              <dt className="text-xs font-medium text-muted">Encryption</dt>
              <dd className="mt-1 font-display text-sm font-semibold text-fg">
                AES-256-GCM · 5 MiB chunks
              </dd>
            </div>
            <div className="sm:px-6">
              <dt className="text-xs font-medium text-muted">Key transport</dt>
              <dd className="mt-1 font-display text-sm font-semibold text-fg">
                #fragment, Split-Key &amp; X25519
              </dd>
            </div>
            <div className="sm:px-6">
              <dt className="text-xs font-medium text-muted">Verifiable proof</dt>
              <dd className="mt-1 font-display text-sm font-semibold text-fg">
                Ed25519 + SHA-256 chains
              </dd>
            </div>
            <div className="sm:pl-6">
              <dt className="text-xs font-medium text-muted">Vault &amp; quorum</dt>
              <dd className="mt-1 font-display text-sm font-semibold text-fg">
                Passkey PRF &amp; GF(256) Shamir
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Band 2: Full-Bleed Soft Neutral Architecture Band */}
      <section
        aria-labelledby="how-it-works-heading"
        className="border-b border-border/80 bg-canvas"
      >
        <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-16 sm:px-6 lg:py-20">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-accent">
              Zero-knowledge architecture
            </p>
            <h2
              id="how-it-works-heading"
              className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl"
            >
              Client-encrypted delivery in three verifiable stages
            </h2>
          </div>

          <ArchitectureDiagram />
        </div>
      </section>

      {/* Band 3: Full-Bleed Crisp White Feature Showcase + 6-Item Strip */}
      <section
        aria-labelledby="capabilities-heading"
        className="border-b border-border/80 bg-surface"
      >
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-accent">
              Built for client-facing teams
            </p>
            <h2
              id="capabilities-heading"
              className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl"
            >
              Everything needed for zero-trust handoffs and intake
            </h2>
          </div>

          {/* 3 Featured Workflow Cards */}
          <div className="mt-10 grid gap-6 lg:grid-cols-3">
            {FEATURED_WORKFLOWS.map((workflow) => (
              <div
                key={workflow.title}
                className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-6 gw-shadow-card"
              >
                <div>
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft">
                    {renderWorkflowIcon(workflow.icon)}
                  </span>
                  <h3 className="mt-5 font-display text-lg font-semibold tracking-tight text-fg">
                    {workflow.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                    {workflow.description}
                  </p>
                </div>

                <ul className="mt-6 space-y-2.5 border-t border-border pt-5 text-xs leading-relaxed text-fg-secondary">
                  {workflow.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2">
                      <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Compact 6-Item Borderless Capability Strip */}
          <div className="mt-14 grid gap-x-8 gap-y-8 border-t border-border pt-12 sm:grid-cols-2 lg:grid-cols-3">
            {CAPABILITY_STRIP.map((item) => (
              <div key={item.title} className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft">
                  {renderStripIcon(item.icon)}
                </span>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-fg">
                    {item.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-fg-secondary">
                    {item.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Band 4: High-Contrast Deep-Navy Final CTA Band */}
      <section className="bg-canvas">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <div className="flex flex-col items-start justify-between gap-8 rounded-2xl bg-fg px-8 py-12 text-white gw-shadow-elevated lg:flex-row lg:items-center lg:px-12 lg:py-14">
            <div className="max-w-2xl space-y-2.5">
              <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Don&apos;t take zero-knowledge claims on faith — verify them live
              </h2>
              <p className="text-sm leading-relaxed text-white/80">
                Test AES-256-GCM chunk framing, trigger AEAD tamper detection,
                split GF(256) Shamir quorum shares, or inspect Ed25519 receipts
                offline inside your browser.
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <Link
                href={session ? "/app/send" : "/signup"}
                className={buttonStyles({ variant: "primary", size: "lg" })}
              >
                {session ? "Send Transfer" : "Create Free Account"}
              </Link>
              <Link
                href="/verify"
                className="inline-flex h-10.5 items-center justify-center rounded-lg border border-white/25 bg-white/10 px-5 text-sm font-medium text-white transition-colors hover:bg-white/20"
              >
                Launch Verify Lab
              </Link>
              <Link
                href="/security"
                className="inline-flex h-10.5 items-center justify-center rounded-lg px-4 text-sm font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
              >
                Read Security Architecture
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
