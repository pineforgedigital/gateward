import type { Metadata } from "next";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  MattersMockup,
  RoomControlsMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  AlertTriangleIcon,
  FileCheckIcon,
  FolderLockIcon,
  LockIcon,
  MessageSquareLockIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Law Firms & Legal Operations | Gateward Solutions",
  description:
    "Protect client confidentiality with private encrypted Client Folders, sequential multi-party Sign-Off Receipts, closing Client Rooms, and verified deletion certificates.",
  openGraph: {
    title: "Law Firms & Legal Operations | Gateward Solutions",
    description:
      "Ephemeral zero-knowledge transfers and verifiable closing cleanup built for legal teams.",
    type: "website",
  },
};

const LEGAL_BENEFITS = [
  {
    icon: LockIcon,
    title: "Client names stay private",
    description:
      "Client Folder titles, counterparty reference numbers, and private notes encrypt inside your browser so Gateward's database never stores readable client names.",
  },
  {
    icon: FileCheckIcon,
    title: "Multi-party Sign-Off Receipts",
    description:
      "Require 2 to 5 recipients to sign a sequential confirmation receipt verifying exact document integrity before marking a closing package complete.",
  },
  {
    icon: MessageSquareLockIcon,
    title: "Temporary closing Client Rooms",
    description:
      "Coordinate redlines, wire instructions, and final signature pages inside a temporary two-way room with optional separate passcodes.",
  },
  {
    icon: AlertTriangleIcon,
    title: "One-click Close & burn",
    description:
      "Once a deal closes, close the Client Folder and permanently purge every linked transfer, File Request, and Client Room in one action.",
  },
  {
    icon: FolderLockIcon,
    title: "Signed deletion & Sign-Off Receipts",
    description:
      "Export signed receipts and tamper-evident event logs proving when items were delivered, acknowledged, and permanently erased.",
  },
  {
    icon: ShieldIcon,
    title: "Firm-wide policy guardrails",
    description:
      "Mandate member MFA, passcodes, watermarked previews, 6-digit email verification, and tight expiration caps across every transfer attached to an organization Client Folder.",
  },
] as const;

export default async function LegalSolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Solutions", href: "/solutions" },
          { label: "Law Firms & Legal" },
        ]}
        eyebrow="Solutions · Law Firms & Legal Ops"
        title="Confidential closing rooms and Client Folder transfers with provable cleanup."
        description="Exchange diligence packages, settlement instructions, and signed documents with multi-party Sign-Off Receipts, then Close & burn the entire engagement when done."
        primaryCta={{
          href: session ? "/app/matters" : "/signup",
          label: session ? "Open Client Folders" : "Get started free",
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
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
          {LEGAL_BENEFITS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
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
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Deal closings & settlements"
          title="Temporary two-way rooms without external client logins"
          description="Outside counsel and opposing parties join a Client Room using a single protected link and optional phone-shared passcode. Every file and note wipes clean when the engagement ends."
          bullets={[
            "Delete after viewing automatically paused when 2–5 sequential signers are required",
            "In-browser image redaction & EXIF removal before uploading scanned exhibits",
            "Rotate access PINs or pause guest uploads anytime without closing early",
            "Up to 7d (Free) or 30d (Pro/Team) retention prevents forgotten closing liability",
          ]}
          visual={<RoomControlsMockup />}
          cta={{
            href: "/product/matters",
            label: "Explore Client Folders & Compliance Packs",
          }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Protect your next closing or diligence exchange"
        description="Keep client folder titles private, verify every delivery, and prove permanent deletion."
        primaryCta={{
          href: session ? "/app/matters" : "/signup",
          label: session ? "Open Client Folders" : "Get started free",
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
