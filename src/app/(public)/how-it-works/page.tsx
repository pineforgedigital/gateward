import type { Metadata } from "next";
import Link from "next/link";
import { ArchitectureDiagram } from "@/components/public/ArchitectureDiagram";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { DeletionCertificateMockup } from "@/components/public/marketing/ProductMockups";
import {
  AlertBanner,
  buttonStyles,
  CheckIcon,
  EyeOffIcon,
  LockIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "How Gateward Works | Browser-Encrypted File Transfers",
  description:
    "See how Gateward encrypts files inside your browser, protects shared links and client uploads, and confirms permanent deletion with signed certificates.",
  openGraph: {
    title: "How Gateward Works | Browser-Encrypted File Transfers",
    description:
      "3-step lifecycle, honest transparency table of what Gateward never sees vs. sees temporarily, and a 30-second DevTools verification guide.",
    type: "website",
  },
};

const LIFECYCLE_STEPS = [
  {
    step: "Step 01",
    title: "Locked in your browser before upload",
    summary:
      "When you choose a file or type a secret note, your browser generates a fresh encryption key and scrambles both the file contents and original filename before a single byte leaves your device.",
    detail:
      "Gateward receives only unrecognizable encrypted blocks, never your files, filenames, passwords, or unlock keys.",
  },
  {
    step: "Step 02",
    title: "Shared privately and opened in seconds",
    summary:
      "Send a private link, a 6-digit email verification code, or a branded upload request link. Your client never has to register, remember a password, or install special software.",
    detail:
      "Even link-preview bots in Slack, iMessage, and email scanners cannot trigger single-view deletion because opening requires an explicit click.",
  },
  {
    step: "Step 03",
    title: "Permanently deleted with a verified certificate",
    summary:
      "Every transfer, File Request, and Client Room has a strict countdown timer, from a single view up to 7 days on Free (or 30 days on Pro & Team). You can also delete immediately at any time.",
    detail:
      "When an item burns or expires, Gateward purges the encrypted chunks and signs a tamper-proof deletion certificate you can verify offline.",
  },
] as const;

const NEVER_SEES_ITEMS = [
  {
    item: "File contents & document text",
    reason: "Encrypted inside your browser into fixed scrambled blocks before upload.",
  },
  {
    item: "Original filenames, file types & intake answers",
    reason: "Bundled into encrypted metadata so our database never records sensitive client filenames.",
  },
  {
    item: "Secret messages, passwords & API keys",
    reason: "Scrambled in browser memory before leaving your computer or phone.",
  },
  {
    item: "Private client names, Client Folder titles & tags",
    reason: "Protected with your personal account key so only you and authorized team members can read them.",
  },
  {
    item: "Account passwords & unlock keys",
    reason: "URL unlock fragments stay solely in the browser address bar; passwords derive local keys cleanly.",
  },
  {
    item: "Original images before redaction",
    reason: "In-browser image blackouts and camera metadata stripping happen before encryption and upload.",
  },
] as const;

const DOES_SEE_ITEMS = [
  {
    item: "Your account email & organization name",
    retention: "Kept while your account is active for sign-in, team invites, and billing receipts.",
  },
  {
    item: "Delivery timestamps, byte counts & open counters",
    retention: "Used to enforce download caps and automatic expiration; links to your signed audit log.",
  },
  {
    item: "Recipient delivery & reminder email addresses",
    retention: "Automatically scrubbed from the database right after email delivery or when the transfer opens or burns.",
  },
  {
    item: "Salted one-way hashes of IP addresses",
    retention: "Used for rate limiting and audit verification. Raw IP addresses are never stored in audit logs.",
  },
  {
    item: "Generic portal titles & checklist slot names",
    retention: "Shown on public upload links so clients know what document goes in each slot. Keep these free of sensitive PII.",
  },
] as const;

const DEVTOOLS_STEPS = [
  {
    num: "01",
    title: "Open Network tab in Chrome or Edge DevTools",
    detail:
      "Right-click any page, click Inspect → Network, and keep Preserve log enabled while sending a test secret note.",
  },
  {
    num: "02",
    title: "Watch the /api/transfers/init & S3 upload requests",
    detail:
      "Inspect the outgoing request payloads: you will only see random byte buffers, chunk counts, and a SHA-256 verification metadata blob, never your secret text or filename.",
  },
  {
    num: "03",
    title: "Check the private #fragment URL",
    detail:
      "Everything after the # symbol in a /d/[id]#key or /r/[id]#key link is never transmitted in HTTP requests by any web browser standard.",
  },
  {
    num: "04",
    title: "Verify certificates & audit chains offline",
    detail:
      "Download any Verified Deletion Certificate or Compliance Pack JSON and drop it into Gateward's browser-only Verification Tools to confirm every signature locally.",
  },
] as const;

export default async function HowItWorksPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "How it works" }]}
        eyebrow="How Gateward works"
        title="How Gateward moves sensitive files without leaving copies behind."
        description="Password managers and permanent cloud folders are built to keep files forever. Gateward is built to move sensitive documents from A to B safely, then delete every trace on schedule."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send a file now" : "Get started free",
        }}
        secondaryCta={{
          href: "/verify",
          label: "Test encryption live",
        }}
        visual={<DeletionCertificateMockup />}
      />

      {/* Visual 3-Step Lifecycle */}
      <MarketingSection
        tone="canvas"
        eyebrow="Three-step lifecycle"
        title="Fast for recipients. Blind to our servers."
        description="Whether you are sharing a password, sending tax returns, collecting W-2s, or running a closing room, every transfer follows the same clean lifecycle."
      >
        <ArchitectureDiagram />

        <div className="mt-6 grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          {LIFECYCLE_STEPS.map((item) => (
            <div
              key={item.step}
              className="flex flex-col justify-between p-6 sm:p-7"
            >
              <div>
                <span className="inline-flex rounded-md border border-accent/20 bg-accent-soft px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-accent">
                  {item.step}
                </span>
                <h3 className="mt-4 font-display text-lg font-semibold tracking-[-0.015em] text-fg">
                  {item.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
                  {item.summary}
                </p>
              </div>

              <p className="mt-5 border-t border-border pt-4 text-xs leading-relaxed text-muted">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </MarketingSection>

      {/* Radical-Honesty Transparency Table */}
      <MarketingSection
        tone="white"
        eyebrow="Complete transparency"
        title="What Gateward never sees vs. what it sees temporarily"
        description="Instead of vague promises, here is an exact breakdown of what touches our servers and what stays strictly inside your browser."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          {/* Never Sees */}
          <div className="bg-canvas/55 p-5 sm:p-7">
            <div className="flex items-center gap-2.5 border-b border-border pb-4">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-success-fg">
                <EyeOffIcon className="h-4 w-4" />
              </span>
              <div>
                <h3 className="font-display text-base font-semibold text-fg">
                  What Gateward never sees
                </h3>
                <p className="text-xs text-muted">
                  Locked locally before leaving your browser
                </p>
              </div>
            </div>

            <ul className="mt-3 divide-y divide-border">
              {NEVER_SEES_ITEMS.map((entry) => (
                <li
                  key={entry.item}
                  className="py-3 first:pt-1 last:pb-0"
                >
                  <p className="flex items-center gap-2 text-xs font-semibold text-fg">
                    <CheckIcon className="h-3.5 w-3.5 shrink-0 text-success" />
                    <span>{entry.item}</span>
                  </p>
                  <p className="mt-1 pl-5.5 text-xs leading-relaxed text-fg-secondary">
                    {entry.reason}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          {/* Temporarily Sees */}
          <div className="bg-surface p-5 sm:p-7">
            <div className="flex items-center gap-2.5 border-b border-border pb-4">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft text-accent">
                <LockIcon className="h-4 w-4" />
              </span>
              <div>
                <h3 className="font-display text-base font-semibold text-fg">
                  What Gateward does see (and when it&apos;s erased)
                </h3>
                <p className="text-xs text-muted">
                  Minimal routing &amp; billing metadata only
                </p>
              </div>
            </div>

            <ul className="mt-3 divide-y divide-border">
              {DOES_SEE_ITEMS.map((entry) => (
                <li
                  key={entry.item}
                  className="py-3 first:pt-1 last:pb-0"
                >
                  <p className="text-xs font-semibold text-fg">{entry.item}</p>
                  <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
                    {entry.retention}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <AlertBanner
          variant="info"
          title="Honest product boundaries"
          className="mt-6"
        >
          Gateward is built for active, short-lived transfers (up to 7 days on
          Free, or 30 days on Pro &amp; Team). It is intentionally not a
          permanent password manager and is{" "}
          <strong>not HIPAA-compliant</strong>; Protected Health Information
          (PHI) is prohibited.
        </AlertBanner>
      </MarketingSection>

      {/* 30-Second DevTools Walkthrough */}
      <MarketingSection
        tone="canvas"
        eyebrow="Verify it yourself"
        title="Verify Gateward in 30 seconds using Chrome DevTools"
        description="You do not need a security degree to check that your files stay scrambled on the wire."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
          {DEVTOOLS_STEPS.map((step, idx) => (
            <div
              key={step.num}
              className={`p-5 sm:p-6 ${
                idx < 2 ? "sm:border-b sm:border-border lg:border-b-0" : ""
              } ${idx % 2 === 0 ? "sm:border-r sm:border-border" : ""}`}
            >
              <span className="font-mono text-xs font-semibold tabular-nums text-accent">
                {step.num}
              </span>
              <h3 className="mt-2 font-display text-base font-semibold tracking-[-0.015em] text-fg">
                {step.title}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                {step.detail}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-8 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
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
            <ShieldIcon className="h-4 w-4" />
            <span>Read technical Security Architecture</span>
          </Link>
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Ready to try your first private transfer?"
        description="Create a free account in seconds to share private links, passwords, and client files without portals or lingering copies."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/product/send",
          label: "Explore Send",
        }}
        tertiaryCta={{
          href: "/pricing",
          label: "View pricing",
        }}
      />
    </div>
  );
}
