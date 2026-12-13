import type { Metadata } from "next";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  CompliancePackMockup,
  MattersMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  AlertTriangleIcon,
  FileCheckIcon,
  FolderLockIcon,
  InboxIcon,
  LayoutDashboardIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Client Folders, Policies & Compliance Packs | Gateward",
  description:
    "Organize transfers, File Requests, and Client Rooms under private encrypted folders with reusable templates, org security rules, Close & burn, and auditor compliance packs.",
  openGraph: {
    title: "Client Folders, Policies & Compliance Packs | Gateward",
    description:
      "Privacy-first organization for client engagements, policy guardrails, and offline-verifiable compliance proof.",
    type: "website",
  },
};

const MATTER_CAPABILITIES = [
  {
    icon: FolderLockIcon,
    title: "Private encrypted Client Folders",
    description:
      "Give every tax return, M&A deal, or legal engagement a clean folder. Client names and reference codes stay encrypted under your account and team keys.",
  },
  {
    icon: InboxIcon,
    title: "Reusable request templates",
    description:
      "Save standardized presets (retention windows, passcode rules, intake questions, and document checklist slots) so staff launch consistent requests in one click.",
  },
  {
    icon: ShieldIcon,
    title: "Organization security policy guardrails",
    description:
      "Require team Passkey/TOTP MFA, mandatory passcodes, Delete after viewing mode, watermark previews, email verification codes, and max retention limits.",
  },
  {
    icon: AlertTriangleIcon,
    title: "One-click Close & burn",
    description:
      "When an engagement wraps up, close the Client Folder and permanently purge every linked transfer, active File Request, and Client Room in a single verified step.",
  },
  {
    icon: FileCheckIcon,
    title: "Offline Auditor Compliance Packs",
    description:
      "Export a self-contained JSON bundle combining tamper-evident activity logs, governance policy snapshots, deletion receipts, and multi-signer Sign-Off Receipts.",
  },
  {
    icon: LayoutDashboardIcon,
    title: "Ctrl+K workspace command palette",
    description:
      "Jump straight into any unlocked Client Folder, template, or workspace view from anywhere in the app without hunting through menus.",
  },
] as const;

export default async function ProductMattersPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Product" },
          { label: "Client Folders" },
        ]}
        eyebrow="Product · Governance & Organization"
        title="Organize every client engagement without exposing client names."
        description="Group deliveries, File Requests, and Client Rooms under private encrypted Client Folders, enforce team-wide security policies, and prove cleanup with offline compliance packs."
        primaryCta={{
          href: session ? "/app/matters" : "/signup",
          label: session ? "Open Client Folders" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
        visual={
          <div className="rounded-2xl border border-accent/15 bg-gradient-to-br from-accent-soft/50 via-canvas to-sage-soft/40 p-3 sm:p-4">
            <MattersMockup />
          </div>
        }
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Built for firms & teams"
        title="Control without surveillance"
        description="Organization admins set firm-wide rules and export verifiable compliance records while every folder title, filename, and secret stays unreadable to Gateward."
      >
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {MATTER_CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="gw-card-lift rounded-2xl border border-border bg-surface p-6 gw-shadow-card"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-bronze-soft text-bronze-fg">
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
          eyebrow="End-of-engagement certainty"
          title="Close, burn, and verify every record offline"
          description="Auditors and compliance leads do not need live server access or plaintext visibility to confirm your retention rules were followed. Drop any exported Compliance Pack JSON into Verification Tools to verify every signature and hash chain locally."
          bullets={[
            "Folder titles and notes unlock only inside your browser",
            "Templates automatically clamp to stricter organization security policies",
            "Close & burn cleanly purges every linked transfer, File Request, and Client Room",
            "Auditor Compliance Packs verify tamper-evident event chains and signed receipts",
          ]}
          visual={
            <div className="rounded-2xl border border-accent/15 bg-gradient-to-br from-accent-soft/50 via-canvas to-sage-soft/40 p-3 sm:p-4">
              <CompliancePackMockup />
            </div>
          }
          cta={{ href: "/verify", label: "Try Compliance Pack verification" }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Bring repeatable, verifiable privacy to your client engagements"
        description="Start free or set up a Team workspace with organization policies, custom domains, and compliance packs."
        primaryCta={{
          href: session ? "/app/matters" : "/signup",
          label: session ? "Open Client Folders" : "Get started free",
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
