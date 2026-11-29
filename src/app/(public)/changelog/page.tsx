import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { Badge, CheckIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Changelog — Gateward",
  description:
    "Plain-English product updates covering Gateward's encryption workflows, client intake checklists, privacy redaction tools, compliance packs, and UX improvements.",
  openGraph: {
    title: "Changelog — Gateward",
    description:
      "Follow what's shipped across Gateward's zero-knowledge transfer platform.",
    type: "website",
  },
};

const RELEASES = [
  {
    category: "Experience & public guide",
    title: "Plain-English UX, Crisp Light emails & expanded public site",
    summary:
      "Simplified transfer creation with one-click presets, collapsible advanced drawers with active summary chips, Crisp Light notification emails, How It Works, Product guides, Industry Solutions, Help Center, and Developer Docs.",
    highlights: [
      "Three-preset Send bar honoring active organization security rules",
      "Technical hashes and fingerprints tucked cleanly behind disclosure controls",
      "WCAG luminance-aware button contrast across branded client emails",
    ],
  },
  {
    category: "Compliance & verification",
    title: "Auditor Compliance Packs, Multi-Signer Confirmations & Cmd+K Palette",
    summary:
      "Export offline-verifiable compliance packs combining hash-chained transfer and governance logs, require 2–5 sequential signed confirmations, and navigate matters fast with Cmd+K.",
    highlights: [
      "One-click gateward-compliance-pack-v1 export and offline verification",
      "Multi-party sequential attestation chains protected against premature burn",
      "Cmd+K command palette searching local unlocked Matter folders",
    ],
  },
  {
    category: "In-browser privacy tools",
    title: "Local Image Redaction, Watermarked Previews & PII Warnings",
    summary:
      "Redact PNG, JPEG, and WebP scans on a local HTML canvas with automatic camera EXIF removal, apply faint viewer watermarks on previews, and catch sensitive text before sending.",
    highlights: [
      "Canvas blackout editor strips GPS/camera metadata without server uploads",
      "Watermarked RAM previews configurable per transfer, template, or org policy",
      "Linear-time in-browser PII & private-key scanner with one-click masking",
    ],
  },
  {
    category: "Smart client intake",
    title: "Checklist Document Slots & Pure-SVG Phone QR Scanning",
    summary:
      "Turn upload links into guided document checklists where reviewers approve clean submissions or open individual slots for replacement scans captured straight from a client's phone.",
    highlights: [
      "Named upload slots with live status badges and replacement guidance notes",
      "100% browser-rendered QR codes linking desktop checklists to mobile camera scan",
      "Zero leakage of client filenames on unauthenticated public checklist status",
    ],
  },
  {
    category: "Scale & portals",
    title: "Bulk Client Dispatch, Branded Firm Portals & Automated Reminders",
    summary:
      "Generate independent encrypted client links or intake invites from CSV lists, host public portal directories at /p/[slug] or custom domains, and schedule unviewed reminders.",
    highlights: [
      "Bounded 3-worker client encryption runner with RAM key cleanup",
      "Branded Firm Portals displaying only explicitly portal-listed dropboxes",
      "Automatic scrubbing of reminder addresses once sent, opened, or burned",
    ],
  },
  {
    category: "Organization & rooms",
    title: "Client Matters, Request Templates, Exchange Rooms & 3-Tier Recovery",
    summary:
      "Group deliveries, dropboxes, and two-way Exchange Rooms inside private encrypted Client Matter folders, enforce team policies, and recover accounts smoothly via Passkey or Recovery Key.",
    highlights: [
      "Idempotent Close & Burn across all active items inside a Matter",
      "Two-way /r/[id] encrypted Exchange Rooms with verified deletion certificates",
      "Passkey biometric PRF unlock and three-tier password recovery workflow",
    ],
  },
  {
    category: "Core platform",
    title: "Team Approvals, BYOS Storage, Scoped API Keys, CLI & Live Verify Lab",
    summary:
      "Foundation releases introducing native Web Crypto 5 MiB chunk encryption, Split-Key Email + 6-digit verification, multi-file bundles, M-of-N team approvals, BYOS S3/R2 buckets, webhooks, CLI, and /verify.",
    highlights: [
      "Strict nonced Content Security Policy across every dynamic route",
      "Off-thread Web Crypto Proof-of-Work replacing frustrating CAPTCHAs",
      "Offline SHA-256 hash-chain and Ed25519 receipt verification",
    ],
  },
] as const;

export default async function ChangelogPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        eyebrow="Changelog"
        title="What we've shipped in Gateward."
        description="Every release keeps core browser encryption untouched while making client handoffs simpler to run and easier to verify."
        primaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Release timeline"
        title="Continuous progress across privacy, usability, and audit proof"
      >
        <div className="space-y-5">
          {RELEASES.map((rel) => (
            <article
              key={rel.title}
              className="rounded-2xl border border-border bg-surface p-6 gw-shadow-card sm:p-7"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="accent" size="sm">
                  {rel.category}
                </Badge>
              </div>
              <h3 className="mt-3 font-display text-lg font-semibold text-fg sm:text-xl">
                {rel.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {rel.summary}
              </p>
              <ul className="mt-4 space-y-2 border-t border-border pt-4 text-xs text-fg-secondary">
                {rel.highlights.map((bullet) => (
                  <li key={bullet} className="flex items-start gap-2">
                    <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        <div className="mt-8 text-xs text-muted">
          Want to verify any of these cryptographic guarantees yourself? Visit{" "}
          <Link href="/verify" className="text-accent underline">
            Live Verify Lab
          </Link>{" "}
          or review{" "}
          <Link href="/docs" className="text-accent underline">
            Developer Docs
          </Link>
          .
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Ready to put the latest release to work?"
        description="Get started free and experience checklist intake, browser redaction, and verified deletion certificates."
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
