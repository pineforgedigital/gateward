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
  DeletionCertificateMockup,
  SendMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  AlertTriangleIcon,
  buttonStyles,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  FileCheckIcon,
  KeyIcon,
  SendIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import { CHROME_WEB_STORE_EXTENSION_URL } from "@/lib/config/links";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/product/send",
  title: "Send Files & Secrets | Gateward",
  description:
    "Send private links, 6-digit email-verified transfers, bulk client dispatches, redacted images, watermarked previews, and signed delivery confirmations.",
  ogDescription:
    "Share sensitive documents and credentials encrypted inside your browser with one-click protection presets and automatic self-destruct.",
});

const SEND_CAPABILITIES = [
  {
    icon: KeyIcon,
    title: "Private links & email verification codes",
    description:
      "Generate a private URL with the unlock key kept strictly in the browser fragment, or let Gateward send an email whose link requires a 6-digit verification code.",
  },
  {
    icon: SendIcon,
    title: "Bulk client dispatch from CSV",
    description:
      "Send a unique encrypted delivery link to dozens of recipients at once with per-recipient tracking and instant revoke-and-burn for remaining unopened links.",
  },
  {
    icon: EyeOffIcon,
    title: "In-browser image redaction & EXIF stripping",
    description:
      "Black out account numbers, SSNs, or signatures on PNG, JPEG, and WebP scans before encryption. Camera GPS coordinates and EXIF tags are wiped automatically.",
  },
  {
    icon: EyeIcon,
    title: "Watermarked safe previews",
    description:
      "Let clients review text, images, and PDFs inside browser memory with a faint viewer watermark instead of downloading unwatermarked copies right away.",
  },
  {
    icon: AlertTriangleIcon,
    title: "Local PII pre-flight warnings",
    description:
      "Gateward scans drafts strictly inside your browser for tax IDs, credit cards, API keys, and private keys, offering one-click masking or stronger passcode locks.",
  },
  {
    icon: FileCheckIcon,
    title: "Signed delivery confirmations",
    description:
      "Require 1 to 5 recipients to sign a tamper-proof confirmation receipt after opening files, tied cryptographically to the exact unlocked documents.",
  },
] as const;

export default async function ProductSendPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Product" },
          { label: "Send files & secrets" },
        ]}
        eyebrow="Product · Outbound Transfers"
        title="Send sensitive files and passwords without inbox risk."
        description="Share passwords, bank details, or client packages with one-click presets. Strip camera metadata or redact scans in your browser, and deliver via private link or 6-digit email verification."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send a file now" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
        visual={<SendMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Built-in safeguards"
        title="Strong protection behind three simple presets"
        description="Pick Quick send, High security, or Formal receipt, or customize download caps, scheduled embargoes, unviewed reminders, and multi-signer confirmations."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
          {SEND_CAPABILITIES.map((cap, idx) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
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
                  {cap.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {cap.description}
                </p>
              </div>
            );
          })}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Recipient experience"
          title="Protected from preview bots, with a 15-second undo window"
          description="Chat link previewers in Slack, Teams, or Outlook never accidentally consume your single-view links. Opening requires an explicit click, and every email transfer includes a 15-second cancel-and-delete buffer."
          bullets={[
            "15-second Undo-Send countdown lets you cancel and delete before the email leaves",
            "Optional separate passcode auto-deletes the transfer after 5 wrong guesses",
            "Resumable 5 MiB chunked streaming supports large multi-file client bundles",
            "Instant Kill Switch deletion issues a signed Verified Deletion Certificate",
          ]}
          visual={<DeletionCertificateMockup />}
          cta={{ href: "/pricing", label: "Compare Free, Pro & Team limits" }}
        />
      </MarketingSection>

      <MarketingSection
        tone="canvas"
        eyebrow="Chrome browser extension"
        title="Encrypt text or files straight from your toolbar"
        description="Install the official Gateward extension to right-click any selected text on a web page or encrypt up to 50 files directly in browser memory. Unlock keys stay inside the #fragment link and never touch disk."
      >
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 sm:flex-row sm:items-center sm:justify-between gw-shadow-card">
          <div className="max-w-xl space-y-1">
            <p className="font-display text-base font-semibold text-fg">
              Works on Chrome, Edge, Brave, and Arc
            </p>
            <p className="text-sm text-fg-secondary">
              Connect once with a scoped <span className="font-mono text-fg">gw_live_*</span>{" "}
              API key and copy encrypted share links in one click.
            </p>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:shrink-0">
            <a
              href={CHROME_WEB_STORE_EXTENSION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={`${buttonStyles({ variant: "primary", size: "md" })} w-full justify-center sm:w-auto`}
            >
              <span>Install from Chrome Web Store</span>
              <ExternalLinkIcon className="h-4 w-4" />
            </a>
            <Link
              href="/docs#browser-extension"
              className={`${buttonStyles({ variant: "secondary", size: "md" })} w-full justify-center sm:w-auto`}
            >
              Setup guide in Developer Docs
            </Link>
          </div>
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Replace unencrypted email attachments today"
        description="Send your first browser-encrypted link or 6-digit email transfer free, with zero recipient signup required."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Open Send composer" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how it works",
        }}
        tertiaryCta={{
          href: "/product/dropboxes",
          label: "Next: File Requests",
        }}
      />
    </div>
  );
}
