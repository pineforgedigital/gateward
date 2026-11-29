import type { Metadata } from "next";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { MattersMockup } from "@/components/public/marketing/ProductMockups";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "IT & Security Teams — Gateward Solutions",
  description:
    "Enforce organization security policies, isolate encrypted data in your own S3 or Cloudflare R2 bucket, require Shamir team approval quorums, and export offline auditor packs.",
  openGraph: {
    title: "IT & Security Teams — Gateward Solutions",
    description:
      "Zero-knowledge client transfers with BYOS storage isolation, scoped API keys, HMAC webhooks, and verifiable audit chains.",
    type: "website",
  },
};

const SECURITY_CONTROLS = [
  {
    title: "BYOS S3 & Cloudflare R2 isolation",
    description:
      "Connect your organization's own S3-compatible bucket. Access credentials stay AES-256-GCM encrypted at rest, and ciphertext purges directly on expiration or burn.",
  },
  {
    title: "Organization policy enforcement",
    description:
      "Lock down mandatory passcodes, forced burn-after-view, watermarked previews, Split-Key email delivery, max retention ceilings, and allowed recipient domains.",
  },
  {
    title: "M-of-N Shamir team approvals",
    description:
      "Prevent single-administrator unilateral decryption on sensitive dropboxes by requiring M-of-N GF(256) partner approvals before keys unwrap.",
  },
  {
    title: "Scoped API keys & HMAC webhooks",
    description:
      "Issue SHA-256 hashed gw_live_* bearer tokens across five granular scopes and subscribe to 18 real-time lifecycle events signed with HMAC-SHA-256.",
  },
  {
    title: "Passkey PRF & Web Crypto PoW",
    description:
      "Unlock account vaults via hardware biometrics and block automated abuse silently using off-thread SHA-256 Proof-of-Work challenges instead of CAPTCHAs.",
  },
  {
    title: "Offline Auditor Compliance Packs",
    description:
      "Export gateward-compliance-pack-v1 JSON bundles pairing hash-chained transfer and governance logs with policy snapshots and Ed25519 receipts.",
  },
] as const;

export default async function ItSecuritySolutionsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        eyebrow="Solutions · IT & Security Teams"
        title="Eliminate shadow file sharing without slowing the business down."
        description="Give employees an effortless, policy-enforced transfer channel with BYOS S3/R2 bucket control, Shamir quorums, and cryptographic audit evidence."
        primaryCta={{
          href: session ? "/app/team" : "/signup",
          label: session ? "Manage Team Policies" : "Get started free",
        }}
        secondaryCta={{
          href: "/security",
          label: "Read Security Architecture",
        }}
        visual={<MattersMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Enterprise governance"
        title="Strict cryptographic controls with zero server plaintext"
        description="Gateward enforces strict nonce CSP (`default-src 'none'`), native Web Crypto encryption, and verifiable telemetry without taking custody of plaintext files or keys."
      >
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {SECURITY_CONTROLS.map((ctrl) => (
            <div
              key={ctrl.title}
              className="rounded-2xl border border-border bg-surface p-6 gw-shadow-card"
            >
              <h3 className="font-display text-base font-semibold text-fg">
                {ctrl.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {ctrl.description}
              </p>
            </div>
          ))}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Built for verifiable compliance"
          title="Audit trails and deletion receipts verifiable without trusting Gateward"
          description="Every transfer event, team role update, policy edit, and compliance pack export hashes into tamper-evident SHA-256 chains backed by our /.well-known/receipt-keys Ed25519 key."
          bullets={[
            "Raw IP addresses are never logged — only salted hashes in audit records",
            "Verified custom domains enforce strict per-tenant isolation in request middleware",
            "Outgoing webhook targets pass strict SSRF private-IP and redirect defenses",
            "gateward audit verify & gateward receipt verify validate evidence completely offline",
          ]}
          visual={<MattersMockup />}
          cta={{ href: "/docs", label: "Explore API, Webhooks, CLI & BYOS Docs" }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Verify every cryptographic claim inside your own browser"
        description="Test live AES-256-GCM chunk framing, inspect our threat model, or read developer docs."
        primaryCta={{
          href: "/verify",
          label: "Launch Live Verify Lab",
        }}
        secondaryCta={{
          href: "/docs",
          label: "Developer docs",
        }}
        tertiaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
      />
    </div>
  );
}
