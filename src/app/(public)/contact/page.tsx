import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  AlertBanner,
  AlertTriangleIcon,
  BuildingIcon,
  buttonStyles,
  CopyButton,
  HelpCircleIcon,
  ShieldIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_ENTITY_NAME,
  LEGAL_REPORT_ABUSE_MAILTO,
  LEGAL_SECURITY_EMAIL,
  LEGAL_SUPPORT_EMAIL,
} from "@/lib/legal/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/contact",
  title: "Contact Us | Gateward",
  description:
    "Reach Gateward and Pineforge Digital LLC for team & custom domain inquiries, account support, security disclosures, or urgent abuse reports.",
  ogDescription:
    "Clear routing for team inquiries, product support, security reports, and abuse notices.",
});

const CONTACT_CHANNELS = [
  {
    icon: BuildingIcon,
    title: "General, early access & team inquiries",
    email: LEGAL_CONTACT_EMAIL,
    href: `mailto:${LEGAL_CONTACT_EMAIL}?subject=Gateward%20Early%20Access%20%26%20Team%20Inquiry`,
    description:
      "Request early Pro or Team beta access, ask about Custom Storage (S3/R2) or custom portal hostnames, or review a B2B Data Processing Addendum.",
    secondaryLink: { href: "/pricing", label: "View pricing & DPA" },
  },
  {
    icon: HelpCircleIcon,
    title: "Account & technical support",
    email: LEGAL_SUPPORT_EMAIL,
    href: `mailto:${LEGAL_SUPPORT_EMAIL}?subject=Gateward%20Support%20Request`,
    description:
      "Help with workspace recovery options, Passkey or TOTP MFA lockouts, billing settings, or File Request / Client Room questions.",
    secondaryLink: { href: "/help", label: "Browse Help Center" },
  },
  {
    icon: ShieldIcon,
    title: "Security & vulnerability disclosures",
    email: LEGAL_SECURITY_EMAIL,
    href: `mailto:${LEGAL_SECURITY_EMAIL}?subject=Gateward%20Security%20Report`,
    description:
      "Report a security vulnerability or inspect our published contact metadata. Remember never to include plaintext user secrets or passwords.",
    secondaryLink: {
      href: "/.well-known/security.txt",
      label: "View security.txt",
    },
  },
  {
    icon: AlertTriangleIcon,
    title: "Abuse & urgent takedowns",
    email: LEGAL_SECURITY_EMAIL,
    href: LEGAL_REPORT_ABUSE_MAILTO,
    description:
      "Flag phishing, malware, DMCA notices, or prohibited material immediately via our public abuse reporting portal.",
    secondaryLink: { href: "/report", label: "Open /report portal" },
  },
] as const;

interface ContactPageProps {
  searchParams?: Promise<{
    plan?: string | string[];
  }>;
}

export default async function ContactPage({ searchParams }: ContactPageProps) {
  const session = await getCurrentSession();
  const resolved = searchParams ? await searchParams : undefined;
  const rawPlan = Array.isArray(resolved?.plan)
    ? resolved?.plan[0]
    : resolved?.plan;
  const requestedPlan =
    rawPlan === "pro" || rawPlan === "team" ? rawPlan : null;
  const requestedPlanLabel = requestedPlan === "team" ? "Team" : "Pro";

  return (
    <div>
      <MarketingHero
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Contact" }]}
        eyebrow="Contact"
        title="Reach the right Gateward team directly."
        description="Whether you are rolling out Custom Storage for an organization, recovering access to an account, or reporting abuse, use the direct channel below."
        primaryCta={{
          href: "/help",
          label: "Search Help Center",
        }}
        secondaryCta={{
          href: "/status",
          label: "Check System Status",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Direct channels"
        title="How to get in touch"
        description="Because Gateward is zero-knowledge, our team can never inspect or recover your unencrypted files or URL #fragment keys."
      >
        {requestedPlan && (
          <AlertBanner
            variant="info"
            title={`Request early Gateward ${requestedPlanLabel} beta access`}
            className="mb-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>
                Self-serve {requestedPlanLabel} billing is opening soon. Email{" "}
                <span className="font-mono font-medium text-fg">
                  {LEGAL_CONTACT_EMAIL}
                </span>{" "}
                with your Gateward account email to request early{" "}
                {requestedPlanLabel} beta access.
              </p>
              <a
                href={`mailto:${LEGAL_CONTACT_EMAIL}?subject=${encodeURIComponent(`Gateward ${requestedPlanLabel} Early Access Request`)}`}
                className={buttonStyles({ variant: "primary", size: "sm" })}
              >
                Request {requestedPlanLabel} access
              </a>
            </div>
          </AlertBanner>
        )}

        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card md:grid-cols-2 md:divide-y-0">
          {CONTACT_CHANNELS.map((channel, idx) => {
            const Icon = channel.icon;
            return (
              <div
                key={channel.title}
                className={`flex flex-col justify-between p-7 ${
                  idx < 2 ? "md:border-b md:border-border" : ""
                } ${idx % 2 === 0 ? "md:border-r md:border-border" : ""}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft/75 text-accent">
                      <Icon className="h-5 w-5" />
                    </span>
                    <CopyButton
                      value={channel.email}
                      label="Copy email"
                      copiedLabel="Copied"
                      variant="outline"
                      size="sm"
                    />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold tracking-[-0.015em] text-fg">
                    {channel.title}
                  </h3>
                  <p className="mt-1 font-mono text-xs text-accent">
                    {channel.email}
                  </p>
                  <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
                    {channel.description}
                  </p>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-5">
                  <a
                    href={channel.href}
                    className={buttonStyles({ variant: "primary", size: "sm" })}
                  >
                    Send email
                  </a>
                  {channel.secondaryLink.href.startsWith("/.well-known/") ? (
                    <a
                      href={channel.secondaryLink.href}
                      className={buttonStyles({
                        variant: "secondary",
                        size: "sm",
                      })}
                    >
                      {channel.secondaryLink.label}
                    </a>
                  ) : (
                    <Link
                      href={channel.secondaryLink.href}
                      className={buttonStyles({
                        variant: "secondary",
                        size: "sm",
                      })}
                    >
                      {channel.secondaryLink.label}
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <AlertBanner
          variant="info"
          title={`Published by ${LEGAL_ENTITY_NAME}`}
          className="mt-8"
        >
          Gateward is a short-lived encrypted file exchange built for active
          client transfers. Please do not email confidential client payloads,
          passwords, or URL <span className="font-mono">#fragment</span> unlock
          keys to support channels.
        </AlertBanner>
      </MarketingSection>

      <MarketingCtaBand
        title="Ready to send or collect files safely?"
        description="Start free in under a minute with zero client account registration required."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/about",
          label: "About Gateward",
        }}
      />
    </div>
  );
}
