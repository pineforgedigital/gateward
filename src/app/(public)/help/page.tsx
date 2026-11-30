import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { ChevronRightIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Help Center — Gateward",
  description:
    "Plain-English answers for clients opening or uploading files, and for account owners setting up 3-tier recovery, team policies, custom domains, and deletion certificates.",
  openGraph: {
    title: "Help Center — Gateward",
    description:
      "Clear guides for both external clients and account owners — zero jargon required.",
    type: "website",
  },
};

const CLIENT_TOPICS = [
  {
    q: "How do I open a private link someone sent me?",
    a: "Click the link and tap Reveal / Open on the confirmation screen. You do not need to create a Gateward account. Your browser downloads the encrypted pieces and unlocks them right on your screen. If the sender set Delete after viewing, make sure you save the file before closing the tab.",
  },
  {
    q: "Why am I asked for a 6-digit email verification code?",
    a: "When someone sends files via email through Gateward, the email link alone cannot unlock the files. On the opening page, click Send verification code, check your email inbox for the 6-digit code, and enter it once. This protects your files if the email is ever forwarded or scanned.",
  },
  {
    q: "Where do I get the separate passcode?",
    a: "The sender chooses an extra passcode and shares it with you over a different channel — usually a phone call or text message. Be careful when typing it: after 5 incorrect guesses, Gateward permanently locks and deletes the transfer to keep your information safe.",
  },
  {
    q: "How do I upload files into a document checklist?",
    a: "Open the upload link (/u/...) your advisor or firm sent you — no login needed. Each requested document has its own slot (such as W-2 Statements or Photo ID). Drop your file directly onto the matching slot, fill out any optional intake questions, and click Encrypt & Upload.",
  },
  {
    q: "Can I scan paper forms with my phone instead of using a desktop scanner?",
    a: "Yes. On desktop upload pages and inside Exchange Rooms, click Scan with phone QR. Point your phone camera at the QR code shown on screen, capture and crop your pages cleanly inside your phone browser, and send them straight into your upload slot — without saving unencrypted photos to Gateward.",
  },
  {
    q: "Why did a link stop working or say Deleted / Expired?",
    a: "Gateward automatically deletes every delivery and file request once its timer runs out (anywhere from 1 hour to 7 days), once a Delete-after-viewing link has been opened, or immediately if the sender hits Delete now. Ask the sender for a fresh link if you still need the file.",
  },
] as const;

const OWNER_TOPICS = [
  {
    q: "How does 3-tier password recovery work if I forget my password?",
    a: "Because Gateward never stores a copy of your unlock keys, losing your password affects encrypted account keys unless you recover properly. Gateward supports three paths: (1) Passkey Reset — if you enrolled a biometric/hardware passkey with PRF support, reset in one tap while preserving all encrypted matter/transfer labels and inbox keys; (2) Recovery Key Reset — enter the 256-bit Recovery Key you saved at sign-up to preserve everything; (3) Email Reset (last resort) — proves inbox ownership but rotates into fresh encryption keys, which means previously encrypted contact inbox drops and private dashboard labels cannot be recovered.",
  },
  {
    q: "How do Verified Deletion & Delivery Certificates work?",
    a: "Every transfer and Exchange Room keeps a tamper-evident SHA-256 event chain and issues a signed Ed25519 receipt confirming creation, signed recipient attestations (if enabled), and cryptographic erasure. Download any receipt or Auditor Compliance Pack JSON and verify it completely offline in Live Verify Lab (/verify) or via the gateward CLI.",
  },
  {
    q: "What do Organization Security Rules enforce?",
    a: "Organization owners and admins can require passcodes on every transfer, enforce Delete after viewing, force safe watermark previews, require Split-Key Email 6-digit verification, cap maximum expiration lifetimes (for example 24 hours instead of 7 days), and restrict email deliveries to approved recipient domains.",
  },
  {
    q: "How do Branded Firm Portals and custom domains work?",
    a: "Upload your firm logo and pick an accent color in Settings or Team settings. You can enable a public directory portal at /p/your-firm listing only the dropboxes you mark as portal-listed, or connect your own custom hostname (such as docs.yourfirm.com) after completing DNS TXT verification.",
  },
  {
    q: "What happens when I click Close & Burn on a Client Matter?",
    a: "Closing and burning a Matter immediately closes the folder and permanently purges every active transfer, open dropbox, and exchange room attached to it in one safe, repeatable sweep — while keeping hash-chained audit records and deletion receipts available for verification.",
  },
] as const;

export default async function HelpPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        eyebrow="Help center"
        title="Clear answers in plain English."
        description="Whether a client just sent you a private link or you manage security rules for an entire firm, find step-by-step help without technical jargon."
        primaryCta={{
          href: "#for-clients",
          label: "Help for clients & recipients",
        }}
        secondaryCta={{
          href: "#for-teams",
          label: "Help for account & team owners",
        }}
      />

      {/* Guardrail #2: Pure-HTML sticky jump index bar */}
      <div className="border-b border-border bg-surface-subtle">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-4 py-3.5 text-xs sm:px-6">
          <span className="font-medium text-muted">Jump to section:</span>
          <a
            href="#for-clients"
            className="rounded-full border border-border bg-surface px-3 py-1 font-medium text-fg-secondary transition-colors hover:border-accent/50 hover:text-accent"
          >
            For clients receiving or uploading files
          </a>
          <a
            href="#for-teams"
            className="rounded-full border border-border bg-surface px-3 py-1 font-medium text-fg-secondary transition-colors hover:border-accent/50 hover:text-accent"
          >
            For account &amp; team owners
          </a>
          <Link
            href="/docs"
            className="rounded-full border border-border bg-surface px-3 py-1 font-medium text-accent transition-colors hover:border-accent/50"
          >
            Developer &amp; IT reference →
          </Link>
        </div>
      </div>

      {/* For Clients */}
      <MarketingSection
        id="for-clients"
        tone="canvas"
        eyebrow="For clients & recipients"
        title="Opening links, verifying codes, and uploading documents"
        description="You never need a Gateward login to open files someone sent you or submit documents into a checklist."
      >
        <div className="scroll-mt-24 space-y-3">
          {CLIENT_TOPICS.map((item) => (
            <details
              key={item.q}
              className="group rounded-2xl border border-border bg-surface gw-shadow-card"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-4 text-sm font-semibold text-fg sm:text-base">
                <span>{item.q}</span>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
              </summary>
              <div className="border-t border-border px-6 py-4 text-sm leading-relaxed text-fg-secondary">
                {item.a}
              </div>
            </details>
          ))}
        </div>
      </MarketingSection>

      {/* For Account & Team Owners */}
      <MarketingSection
        id="for-teams"
        tone="white"
        eyebrow="For account & team owners"
        title="Account recovery, deletion certificates, team rules & domains"
        description="Guides for managing your Gateward workspace, protecting account keys, and configuring firm portals."
      >
        <div className="scroll-mt-24 space-y-3">
          {OWNER_TOPICS.map((item) => (
            <details
              key={item.q}
              className="group rounded-2xl border border-border bg-canvas"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-4 text-sm font-semibold text-fg sm:text-base">
                <span>{item.q}</span>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
              </summary>
              <div className="border-t border-border px-6 py-4 text-sm leading-relaxed text-fg-secondary">
                {item.a}
              </div>
            </details>
          ))}
        </div>
        <p className="mt-6 text-xs text-fg-secondary">
          Still need help with an account, billing question, or abuse report?
          Email{" "}
          <a
            href="mailto:support@gateward.dev"
            className="text-accent underline"
          >
            support@gateward.dev
          </a>{" "}
          or report security concerns to{" "}
          <a
            href="mailto:security@gateward.dev"
            className="text-accent underline"
          >
            security@gateward.dev
          </a>
          .
        </p>
      </MarketingSection>

      <MarketingCtaBand
        title="Need API, webhook, CLI, or BYOS S3 technical documentation?"
        description="Head over to Developer Docs for exact HTTP headers, webhook verification code, CLI flags, and compliance pack specs."
        primaryCta={{
          href: "/docs",
          label: "Read Developer Docs",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
        tertiaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
      />
    </div>
  );
}
