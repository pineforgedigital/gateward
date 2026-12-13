import type { Metadata } from "next";
import Link from "next/link";
import { MarketingBreadcrumbs } from "@/components/public/marketing/MarketingPrimitives";
import { VerifyLabClient } from "@/components/verify/VerifyLabClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cryptographic Verification Tools | Gateward",
  description:
    "Test AES-256-GCM chunk framing, Split-Key HKDF derivation, Shamir quorum math, Ed25519 receipts, and offline SHA-256 audit chains directly in your browser.",
};

export default function VerifyLabPage() {
  return (
    <div>
      <section className="border-b border-border/80 bg-surface gw-hero-backdrop">
        <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
          <MarketingBreadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: "Security", href: "/security" },
              { label: "Verification Tools" },
            ]}
            className="mb-4"
          />
          <h1 className="font-display text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
            Cryptographic Verification Tools
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg-secondary sm:text-base">
            Inspect Gateward&apos;s native Web Crypto AES-256-GCM chunk framing,
            Split-Key HKDF derivation, 1-byte AEAD tamper detection, M-of-N
            GF(256) Shamir quorum math, Ed25519 shredding receipts, and offline
            SHA-256 audit chains directly inside your browser with zero server
            calls.
          </p>

          <nav
            aria-label="Trust center sections"
            className="mt-6 flex flex-wrap items-center gap-2"
          >
            <Link
              href="/security"
              className="rounded-lg border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              Security Architecture
            </Link>
            <Link
              href="/verify"
              aria-current="page"
              className="rounded-lg border border-accent bg-accent-soft px-3.5 py-1.5 text-xs font-semibold text-accent"
            >
              Verification Tools
            </Link>
            <Link
              href="/status"
              className="rounded-lg border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              System Status
            </Link>
            <Link
              href="/legal/dpa"
              className="rounded-lg border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              DPA &amp; Privacy
            </Link>
          </nav>
        </div>
      </section>

      <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        <VerifyLabClient />
      </div>
    </div>
  );
}
