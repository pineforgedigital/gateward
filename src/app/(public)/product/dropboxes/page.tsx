import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  ChecklistReviewMockup,
  DropboxMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  BuildingIcon,
  CheckCircleIcon,
  FileCheckIcon,
  InboxIcon,
  LockIcon,
  UsersIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/product/dropboxes",
  title: "File Requests & Smart Intake | Gateward",
  description:
    "Collect client documents through branded upload checklists with phone camera uploads, Team Approval, and custom domains.",
  ogDescription:
    "Guided document checklists that clients can complete from desktop or mobile.",
});

const DROPBOX_FEATURES = [
  {
    icon: InboxIcon,
    title: "Checklist-style named file slots",
    description:
      "Spell out exactly what you need (W-2s, Photo ID, Operating Agreement) so clients drop each file into the right slot and watch live status.",
  },
  {
    icon: CheckCircleIcon,
    title: "Review & request replacements cleanly",
    description:
      "Approve crisp documents in one click or ask for a clearer scan with a short guidance note. Clients can re-upload a fixed scan without hitting submission caps.",
  },
  {
    icon: FileCheckIcon,
    title: "Local QR phone-to-browser scanning",
    description:
      "Clients on a desktop click Scan with phone, point their phone camera at a locally rendered QR code, snap pages, straighten crops, and upload directly.",
  },
  {
    icon: UsersIcon,
    title: "Multi-person Team Approval",
    description:
      "For sensitive financial or legal submissions, require 2-of-N or M-of-N team members to approve an unlock request before any single person can decrypt.",
  },
  {
    icon: BuildingIcon,
    title: "Branded firm portals & custom domains",
    description:
      "Put your firm name, logo, and accent color on public upload pages, host a clean directory on a branded portal page, or bind your own verified custom hostname.",
  },
  {
    icon: LockIcon,
    title: "Zero-knowledge intake questions",
    description:
      "Pair file uploads with custom intake questions encrypted end-to-end inside your browser so answers stay unreadable to Gateward.",
  },
] as const;

export default async function ProductDropboxesPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Product" },
          { label: "File Requests" },
        ]}
        eyebrow="Product · File Requests"
        title="Collect the exact client documents you need in one place."
        description="Send a guided upload checklist branded for your firm. Clients attach files or scan paper pages with their phone camera, locked directly to your account keys."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Create a File Request" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
        visual={<DropboxMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Smart client intake"
        title="Guided checklists instead of messy email reply chains"
        description="Replace vague 'please send everything back' emails with clear document slots, instant phone scanning, and real-time completion tracking."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
          {DROPBOX_FEATURES.map((feat, idx) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.title}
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
                  {feat.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {feat.description}
                </p>
              </div>
            );
          })}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Zero-knowledge collection"
          title="Encrypted straight to your account or team keys"
          description="Client browsers lock each uploaded document directly to you, or across authorized team partners, so Gateward can never open an uploaded file, read an intake answer, or inspect an original filename."
          bullets={[
            "No external QR image APIs: phone QR codes render 100% locally in the browser",
            "Reused request templates stamp out standard tax, onboarding, or diligence checklists",
            "Pause or clone intake requests anytime without breaking completed submissions",
            "Automatic expiration timers ensure old uploads never linger past 7 days (Free) or 30 days (Pro & Team)",
          ]}
          visual={<ChecklistReviewMockup />}
          cta={{ href: "/solutions", label: "See CPA, agency & legal workflows" }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Collect your next client package without portal passwords"
        description="Launch a checklist File Request in under 30 seconds and invite clients via link or email."
        primaryCta={{
          href: session ? "/app/dropboxes" : "/signup",
          label: session ? "Open File Requests" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how it works",
        }}
        tertiaryCta={{
          href: "/product/rooms",
          label: "Next: Client Rooms",
        }}
      />
    </div>
  );
}
