import type { Metadata } from "next";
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
  EyeIcon,
  EyeOffIcon,
  FileCheckIcon,
  KeyIcon,
  SendIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send Files & Secrets | Gateward",
  description:
    "Send private links, 6-digit email-verified transfers, bulk client dispatches, redacted images, watermarked previews, and signed delivery confirmations.",
  openGraph: {
    title: "Send Files & Secrets | Gateward",
    description:
      "Share sensitive documents and credentials encrypted inside your browser with one-click protection presets and automatic self-destruct.",
    type: "website",
  },
};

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
        visual={
          <div className="rounded-2xl border border-accent/15 bg-gradient-to-br from-accent-soft/50 via-canvas to-sage-soft/40 p-3 sm:p-4">
            <SendMockup />
          </div>
        }
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Built-in safeguards"
        title="Strong protection behind a calm, three-preset composer"
        description="Pick Quick send, High security, or Formal receipt, or customize download caps, scheduled embargoes, unviewed reminders, and multi-signer confirmations."
      >
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {SEND_CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="gw-card-lift rounded-2xl border border-border bg-surface p-6 gw-shadow-card"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Icon className="h-4 w-4" />
                </span>
                <h3 className="mt-4 font-display text-base font-semibold text-fg">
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
          title="Bot-proof opening & 15-second undo-send safety net"
          description="Chat link previewers in Slack, Teams, or Outlook never accidentally consume your single-view links. Opening requires an explicit click, and every email transfer includes a 15-second cancel-and-delete buffer."
          bullets={[
            "15-second Undo-Send countdown lets you cancel and delete before the email leaves",
            "Optional separate passcode auto-deletes the transfer after 5 wrong guesses",
            "Resumable 5 MiB chunked streaming supports large multi-file client bundles",
            "Instant Kill Switch deletion issues a signed Verified Deletion Certificate",
          ]}
          visual={
            <div className="rounded-2xl border border-accent/15 bg-gradient-to-br from-accent-soft/50 via-canvas to-sage-soft/40 p-3 sm:p-4">
              <DeletionCertificateMockup />
            </div>
          }
          cta={{ href: "/pricing", label: "Compare Free, Pro & Team limits" }}
        />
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
