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
  BuildingIcon,
  CodeIcon,
  EyeOffIcon,
  KeyIcon,
  SendIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Dev Agencies, MSPs & Consultants | Gateward Solutions",
  description:
    "Deliver API keys, .env secrets, and sensitive client assets via 6-digit email verification, single-view burn links, PII pre-flight warnings, and automated CLI workflows.",
  openGraph: {
    title: "Dev Agencies, MSPs & Consultants | Gateward Solutions",
    description:
      "Keep credentials out of Slack, Jira, and email threads with self-destructing transfers.",
    type: "website",
  },
};

const AGENCY_FEATURES = [
  {
    icon: KeyIcon,
    title: "Keep .env & API keys out of chat history",
    description:
      "Send database URLs, Stripe secrets, and SSH keys using Delete after viewing links or Split-Key Email requiring a 6-digit verification code.",
  },
  {
    icon: AlertTriangleIcon,
    title: "Local PII & secret pre-flight warnings",
    description:
      "Before sending a text block or config file, Gateward scans inside your browser for private keys, tokens, SSNs, and cards, offering one-click masking.",
  },
  {
    icon: SendIcon,
    title: "15-second Undo-Send buffer",
    description:
      "Picked the wrong recipient email? Cancel and permanently destroy the transfer during the 15-second countdown before notification leaves.",
  },
  {
    icon: EyeOffIcon,
    title: "Redaction & EXIF scrub before sending",
    description:
      "Mask tokens or customer rows on architecture screenshots locally on an HTML canvas before encrypting.",
  },
  {
    icon: BuildingIcon,
    title: "Branded client experience",
    description:
      "Look polished on every transfer: put your agency name, accent color, logo, and verified custom domain on every client delivery and intake link.",
  },
  {
    icon: CodeIcon,
    title: "Automate builds with CLI & webhooks",
    description:
      "Provision client secrets via the zero-knowledge gateward CLI in CI pipelines and receive HMAC-signed webhooks when files are opened or burned.",
  },
] as const;

export default async function AgenciesSolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Solutions", href: "/solutions" },
          { label: "Agencies & MSPs" },
        ]}
        eyebrow="Solutions · Dev Agencies, MSPs & Consultants"
        title="Stop pasting production secrets into Slack and email threads."
        description="Deliver .env bundles, admin credentials, and staging access cleanly in seconds, automatically deleted after viewing and safe from chat link preview bots."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Send a secret" : "Get started free",
        }}
        secondaryCta={{
          href: "/docs",
          label: "Read CLI & API docs",
        }}
        visual={<SendMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Fast & careful"
        title="Built for agencies handing off keys every week"
        description="Replace ad-hoc screenshots and lingering Notion docs with self-destructing transfers your clients can open on the first click."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
          {AGENCY_FEATURES.map((item, idx) => {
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
          eyebrow="Zero chat-bot misfires"
          title="Safe from chat preview bots, with instant burn"
          description="Slack, Teams, and iMessage URL unfurlers never trigger burn counters on Gateward links. Unlocking only runs when a human clicks Reveal / Open inside the browser."
          bullets={[
            "PEM private-key blocks mask completely end-to-end in PII pre-flight masking",
            "Optional 2FA passcode auto-burns on 5 wrong guesses",
            "gateward send --stdin --burn works directly in terminal workflows",
            "Webhook alerts notify Ops channels the moment a credential transfer is opened",
          ]}
          visual={<DeletionCertificateMockup />}
          cta={{ href: "/compare/cloud-drives", label: "Compare vs. cloud drives" }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Ship safer client launches on your next project transfer"
        description="Create a free account to start sending self-destructing credentials and bundles immediately."
        primaryCta={{
          href: session ? "/app/send" : "/signup",
          label: session ? "Open Send" : "Get started free",
        }}
        secondaryCta={{
          href: "/solutions",
          label: "All industry solutions",
        }}
        tertiaryCta={{
          href: "/docs",
          label: "Developer docs",
        }}
      />
    </div>
  );
}
