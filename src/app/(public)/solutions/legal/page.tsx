import type { Metadata } from "next";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  MattersMockup,
  RoomsMockup,
} from "@/components/public/marketing/ProductMockups";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Law Firms & Legal Operations — Gateward Solutions",
  description:
    "Protect client confidentiality with private encrypted Matter folders, sequential multi-party signed delivery confirmations, closing Exchange Rooms, and verified deletion certificates.",
  openGraph: {
    title: "Law Firms & Legal Operations — Gateward Solutions",
    description:
      "Ephemeral zero-knowledge transfers and verifiable closing cleanup built for legal teams.",
    type: "website",
  },
};

const LEGAL_BENEFITS = [
  {
    title: "Client names stay private",
    description:
      "Matter titles, counterparty reference numbers, and private notes encrypt inside your browser so Gateward's database never stores readable client names.",
  },
  {
    title: "Multi-party sequential attestations",
    description:
      "Require 2 to 5 recipients to sign a sequential confirmation receipt over the exact unlocked document hash before marking a closing package complete.",
  },
  {
    title: "Temporary closing Exchange Rooms",
    description:
      "Coordinate redlines, wire instructions, and final signature pages inside a temporary two-way room with optional separate passcodes.",
  },
  {
    title: "One-click Close & Burn",
    description:
      "Once a deal closes, close the Matter folder and permanently shred every linked transfer, dropbox, and exchange room in one action.",
  },
  {
    title: "Signed deletion & delivery certificates",
    description:
      "Export Ed25519-signed receipts and hash-chained event logs proving when items were delivered, attested, and cryptographically erased.",
  },
  {
    title: "Firm-wide policy guardrails",
    description:
      "Mandate passcodes, watermarked previews, 6-digit email verification, and tight TTL caps across every transfer attached to an organization matter.",
  },
] as const;

export default async function LegalSolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        eyebrow="Solutions · Law Firms & Legal Ops"
        title="Confidential closing rooms and matter handoffs with provable cleanup."
        description="Exchange diligence packages, settlement instructions, and signed documents with multi-party delivery confirmations — then Close & Burn the entire engagement when done."
        primaryCta={{
          href: session ? "/app/matters" : "/signup",
          label: session ? "Open Client Matters" : "Get started free",
        }}
        secondaryCta={{
          href: "/compare/email",
          label: "Why replace email attachments",
        }}
        visual={<MattersMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Designed for confidentiality"
        title="Privacy controls matched to modern legal workflows"
        description="Gateward keeps sensitive files off permanent email servers while giving general counsel and managing partners verifiable audit records."
      >
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {LEGAL_BENEFITS.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-border bg-surface p-6 gw-shadow-card"
            >
              <h3 className="font-display text-base font-semibold text-fg">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Deal closings & settlements"
          title="Temporary two-way rooms without external client logins"
          description="Outside counsel and opposing parties join an Exchange Room using a single protected link and optional phone-shared passcode. Every file and note wipes clean when the engagement ends."
          bullets={[
            "Burn-after-viewing automatically blocked when 2–5 sequential signers are required",
            "In-browser image redaction & EXIF removal before uploading scanned exhibits",
            "Export offline Auditor Compliance Packs verifiable in browser or CLI",
            "7-day maximum retention ensures closing files never become forgotten liability",
          ]}
          visual={<RoomsMockup />}
          cta={{
            href: "/product/matters",
            label: "Explore Client Matters & Compliance Packs",
          }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Protect your next closing or diligence exchange"
        description="Keep client matter titles private, verify every delivery, and prove permanent deletion."
        primaryCta={{
          href: session ? "/app/matters" : "/signup",
          label: session ? "Open Matters" : "Get started free",
        }}
        secondaryCta={{
          href: "/solutions",
          label: "All industry solutions",
        }}
        tertiaryCta={{
          href: "/verify",
          label: "Verify receipts offline",
        }}
      />
    </div>
  );
}
