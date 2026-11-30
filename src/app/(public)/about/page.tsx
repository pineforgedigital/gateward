import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { AlertBanner, CheckIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "About Gateward — Philosophy & Radical Honesty",
  description:
    "Why Gateward is built like an ephemeral armored truck rather than a permanent vault — pairing strict client-side cryptography with calm plain-English workflows.",
  openGraph: {
    title: "About Gateward — Philosophy & Radical Honesty",
    description:
      "Complex cryptographic guarantees underneath, calm simplicity on the surface. A Pineforge Digital LLC product.",
    type: "website",
  },
};

const PRINCIPLES = [
  {
    title: "Complex engine, simple surface",
    description:
      "Clients shouldn't need to know what X25519 or HKDF means just to return a signed W-9. Gateward keeps native Web Crypto primitives working quietly underneath while giving senders and clients clear, human workflows.",
  },
  {
    title: "An ephemeral armored truck — never a permanent vault",
    description:
      "Most security headaches happen because old attachments and shared folders outlive their purpose by years. Every delivery, file request, and exchange room in Gateward is built to self-destruct within 7 days max.",
  },
  {
    title: "Core security is never paywalled",
    description:
      "Every Free account receives full browser encryption, passkey biometric unlock, Split-Key Email 6-digit verification, Exchange Rooms, and Verified Deletion Certificates. Paid plans scale storage capacity, retention limits, branding, and team governance.",
  },
  {
    title: "Radical honesty over hype",
    description:
      "No software solves every threat. We document what Gateward never sees, what minimal metadata exists temporarily, what threats remain out of scope (like malware on a local device), and invite anyone to verify proofs offline.",
  },
] as const;

export default async function AboutPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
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

      <MarketingSection
        tone="canvas"
        eyebrow="Product philosophy"
        title="Four principles behind every feature we ship"
        description="Designed by Pineforge Digital LLC for tax preparers, legal counsel, agencies, and security teams."
      >
        <div className="grid gap-6 md:grid-cols-2">
          {PRINCIPLES.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-border bg-surface p-7 gw-shadow-card"
            >
              <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-fg">
                <CheckIcon className="h-4 w-4 shrink-0 text-accent" />
                <span>{item.title}</span>
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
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
          Gateward is an ephemeral encrypted transfer platform built for active
          short-lived handoffs (7 days maximum). It is intentionally not a
          long-term password manager and is{" "}
          <strong>not HIPAA-compliant</strong>; Protected Health Information
          (PHI) is prohibited. Reach the team at{" "}
          <a
            href="mailto:hello@gateward.dev"
            className="text-accent underline"
          >
            hello@gateward.dev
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
        description="Create a free account to test encrypted handoffs, checklists, and Exchange Rooms in under a minute."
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
