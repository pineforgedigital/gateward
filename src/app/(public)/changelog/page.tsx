import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { Badge, CheckIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/changelog",
  title: "Changelog | Gateward",
  description:
    "Product updates covering Gateward's encrypted transfers, client intake checklists, privacy redaction tools, and compliance exports.",
  ogDescription:
    "Follow what's shipped across Gateward's zero-knowledge transfer platform.",
});

const RELEASES = [
  {
    date: "December 2026",
    category: "Workspace controls & security",
    title: "Post-send controls, Client-Side ZIP, Org MFA & 30-day Pro/Team retention",
    summary:
      "Adjust expiration or add views on active links, bulk-burn transfers, pause or clone File Requests, rotate Client Room PINs without losing history, package multi-file downloads into a local ZIP in browser RAM, and enforce member MFA across teams.",
    highlights: [
      "Client-side STORE ZIP bundling across reveals, File Requests & Client Rooms",
      "Organization MFA Enforcement requiring Passkey or Authenticator App access",
      "Up to 30-day configurable retention for Pro and Team workspaces",
    ],
  },
  {
    date: "December 2026",
    category: "Experience & public guide",
    title: "Streamlined composer, cleaner notification emails & product guides",
    summary:
      "Simplified transfer creation with one-click presets, collapsible advanced options with active summary badges, redesigned notification emails, and dedicated Product, Solutions, Help, and Developer pages.",
    highlights: [
      "Three-preset Send bar that respects organization security rules",
      "Technical hashes and key fingerprints tucked neatly behind expandable drawers",
      "High-contrast branded notification emails with readable CTA buttons",
    ],
  },
  {
    date: "November 2026",
    category: "Compliance & verification",
    title: "Auditor Compliance Packs, Sign-Off Receipts & Cmd+K Palette",
    summary:
      "Export verifiable compliance packs combining hash-chained transfer and governance logs, require 2–5 sequential signed receipts, and navigate Client Folders fast with Cmd+K.",
    highlights: [
      "One-click Compliance Pack export and offline verification",
      "Multi-party sequential Sign-Off Receipt chains protected against premature deletion",
      "Cmd+K command palette searching local unlocked Client Folders",
    ],
  },
  {
    date: "November 2026",
    category: "In-browser privacy tools",
    title: "Local Image Redaction, Watermarked Previews & PII Warnings",
    summary:
      "Redact PNG, JPEG, and WebP scans on a local HTML canvas with automatic camera EXIF removal, apply faint viewer watermarks on previews, and catch sensitive text before sending.",
    highlights: [
      "Canvas blackout editor strips GPS/camera metadata without server uploads",
      "Watermarked RAM previews configurable per transfer, template, or org policy",
      "In-browser sensitive-data and private-key warning scanner with one-click masking",
    ],
  },
  {
    date: "October 2026",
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
    date: "October 2026",
    category: "Scale & portals",
    title: "Bulk Client Dispatch, Branded Firm Portals & Automatic Reminders",
    summary:
      "Generate independent encrypted client links or intake invites from CSV lists, host branded firm portal pages on gateward.dev or custom domains, and schedule unviewed reminders.",
    highlights: [
      "Multi-file batch encryption runner with automatic browser memory cleanup",
      "Branded Firm Portals displaying only explicitly portal-listed File Requests",
      "Automatic scrubbing of reminder addresses once sent, opened, or burned",
    ],
  },
  {
    date: "September 2026",
    category: "Organization & rooms",
    title: "Client Folders, Request Templates, Client Rooms & 3-Tier Recovery",
    summary:
      "Group deliveries, File Requests, and two-way Client Rooms inside private encrypted Client Folders, enforce team policies, and recover accounts smoothly via Passkey or Recovery Key.",
    highlights: [
      "One-click Close & burn across all active items inside a Client Folder",
      "Two-way encrypted Client Rooms with verified deletion certificates",
      "Passkey biometric unlock and three-tier password recovery workflow",
    ],
  },
  {
    date: "September 2026",
    category: "Core platform",
    title: "Team Approval, Custom Storage, Scoped API Keys, CLI & Verification Tools",
    summary:
      "Foundation releases introducing browser-side encrypted transfers, 6-digit email verification, multi-file bundles, Team Approval thresholds, Custom Storage S3/R2 buckets, webhooks, CLI, and /verify.",
    highlights: [
      "Strict nonced Content Security Policy across every dynamic route",
      "Off-thread browser checks replacing frustrating CAPTCHAs",
      "Offline receipt and audit log verification",
    ],
  },
] as const;

export default async function ChangelogPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Changelog" }]}
        eyebrow="Changelog"
        title="What we've shipped in Gateward."
        description="Every release keeps core browser encryption untouched while making client transfers simpler to run and easier to verify."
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
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card">
          {RELEASES.map((rel) => (
            <article
              key={rel.title}
              className="grid gap-4 p-6 sm:p-7 lg:grid-cols-[220px_1fr] lg:gap-8"
            >
              <div className="space-y-2">
                <p className="text-xs font-semibold tabular-nums text-fg">
                  {rel.date}
                </p>
                <Badge variant="accent" size="sm">
                  {rel.category}
                </Badge>
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-lg font-semibold tracking-[-0.015em] text-fg sm:text-xl">
                  {rel.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {rel.summary}
                </p>
                <ul className="mt-4 space-y-2 text-xs text-fg-secondary">
                  {rel.highlights.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2">
                      <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>

        <div className="mt-8 text-xs text-muted">
          Want to test the encryption and receipts yourself? Visit{" "}
          <Link href="/verify" className="text-accent underline">
            Verification Tools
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
