import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { AlertBanner } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "About Gateward | Built by Pineforge Digital LLC",
  description:
    "How Gateward pairs browser-side encryption with straightforward, auto-deleting file and secret sharing for everyday use and client teams.",
  openGraph: {
    title: "About Gateward | Built by Pineforge Digital LLC",
    description:
      "Browser-side encryption for everyday private sharing and client document workflows. Built by Pineforge Digital LLC.",
    type: "website",
  },
};

const PRINCIPLES = [
  {
    step: "01",
    badgeClass: "bg-accent-soft text-accent",
    borderClass: "border-t-accent",
    title: "Strong encryption without the learning curve",
    description:
      "Recipients shouldn't need cryptography training just to open a password or return a signed W-9. Gateward keeps strong browser encryption working quietly underneath while giving senders and recipients clear, human workflows.",
  },
  {
    step: "02",
    badgeClass: "bg-sage-soft text-sage-fg",
    borderClass: "border-t-sage",
    title: "Auto-deleting by design, never a permanent archive",
    description:
      "Most security headaches happen because old attachments and shared folders outlive their purpose by years. Every delivery, File Request, and Client Room in Gateward auto-deletes on schedule (up to 7 days on Free or 30 days on Pro & Team).",
  },
  {
    step: "03",
    badgeClass: "bg-info-soft text-info-fg",
    borderClass: "border-t-info",
    title: "Core security is never paywalled",
    description:
      "Every Free account receives full browser encryption, passkey unlock, 6-digit email verification, Client Rooms, and Verified Deletion Certificates. Paid plans scale file size limits, retention limits, branding, and team governance.",
  },
  {
    step: "04",
    badgeClass: "bg-bronze-soft text-bronze-fg",
    borderClass: "border-t-bronze",
    title: "Clear boundaries, verifiable claims",
    description:
      "No software solves every threat. We document what Gateward never sees, what minimal metadata exists temporarily, what threats remain out of scope (like malware on a local device), and invite anyone to verify proofs offline.",
  },
] as const;

const COMPANY_FACTS = [
  { label: "Publisher", value: "Pineforge Digital LLC" },
  { label: "Encryption", value: "Web Crypto AES-256-GCM" },
  { label: "Hosting model", value: "Blind relay (no plaintext stored)" },
  { label: "Auto-delete", value: "1 open, or 1h to 30d" },
] as const;

export default async function AboutPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "About" }]}
        eyebrow="About Gateward"
        title="Security people only use if it feels effortless."
        description="When file portals force clients to create passwords, clients reply to plain email instead. Gateward eliminates client onboarding friction while keeping every file locked strictly inside the browser."
        primaryCta={{
          href: "/how-it-works",
          label: "See how Gateward works",
        }}
        secondaryCta={{
          href: "/verify",
          label: "Verify cryptography live",
        }}
      />

      <section className="border-b border-border/80 bg-surface">
        <div className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-6 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-border">
          {COMPANY_FACTS.map((fact, idx) => (
            <div
              key={fact.label}
              className={
                idx === 0
                  ? "lg:pr-6"
                  : idx === COMPANY_FACTS.length - 1
                    ? "lg:pl-6"
                    : "lg:px-6"
              }
            >
              <p className="text-xs font-medium text-muted">{fact.label}</p>
              <p className="mt-1 font-display text-sm font-semibold text-fg">
                {fact.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      <MarketingSection
        tone="canvas"
        eyebrow="Product philosophy"
        title="Four principles behind every feature we ship"
        description="Designed by Pineforge Digital LLC for everyday private sharing as well as accounting, legal, agency, and security teams."
      >
        <div className="grid gap-6 md:grid-cols-2">
          {PRINCIPLES.map((item) => (
            <div
              key={item.title}
              className={`rounded-2xl border border-border border-t-2 ${item.borderClass} bg-surface p-7 gw-shadow-card`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${item.badgeClass}`}
                >
                  {item.step}
                </span>
                <h3 className="font-display text-lg font-semibold text-fg">
                  {item.title}
                </h3>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </MarketingSection>

      <MarketingSection
        tone="white"
        eyebrow="Publisher & boundaries"
        title="Published by Pineforge Digital LLC"
        description="Gateward is engineered as a standalone zero-knowledge transfer platform with open architectural documentation."
      >
        <AlertBanner variant="info" title="Clear compliance scope">
          Gateward is a short-lived encrypted transfer platform built for active
          client exchanges (up to 7 days on Free, or 30 days on Pro &amp;
          Team). It is intentionally not a
          long-term password manager and is{" "}
          <strong>not HIPAA-compliant</strong>; Protected Health Information
          (PHI) is prohibited. Visit our{" "}
          <Link href="/contact" className="text-accent underline">
            Contact page
          </Link>{" "}
          or reach the team at{" "}
          <a
            href="mailto:contact@gateward.dev"
            className="text-accent underline"
          >
            contact@gateward.dev
          </a>
          , support at{" "}
          <a
            href="mailto:support@gateward.dev"
            className="text-accent underline"
          >
            support@gateward.dev
          </a>
          , or security at{" "}
          <a
            href="mailto:security@gateward.dev"
            className="text-accent underline"
          >
            security@gateward.dev
          </a>
          . Read our full{" "}
          <Link href="/security" className="text-accent underline">
            Security Architecture
          </Link>{" "}
          or check{" "}
          <Link href="/changelog" className="text-accent underline">
            recent updates
          </Link>
          .
        </AlertBanner>
      </MarketingSection>

      <MarketingCtaBand
        title="See the philosophy in action"
        description="Create a free account to test encrypted transfers, checklists, and Client Rooms in under a minute."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/help",
          label: "Visit Help Center",
        }}
        tertiaryCta={{
          href: "/changelog",
          label: "View Changelog",
        }}
      />
    </div>
  );
}
