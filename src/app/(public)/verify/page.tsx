import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import { TrustCenterHeader } from "@/components/public/marketing/MarketingPrimitives";
import { VerifyLabClient } from "@/components/verify/VerifyLabClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/verify",
  title: "Cryptographic Verification Tools | Gateward",
  description:
    "Test AES-256-GCM chunk framing, Split-Key HKDF derivation, Shamir quorum math, Ed25519 receipts, and offline SHA-256 audit chains directly in your browser.",
});

export default function VerifyLabPage() {
  return (
    <div>
      <TrustCenterHeader
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Security", href: "/security" },
          { label: "Verification Tools" },
        ]}
        title="Cryptographic Verification Tools"
        description="Inspect Gateward's native Web Crypto AES-256-GCM chunk framing, Split-Key HKDF derivation, 1-byte AEAD tamper detection, M-of-N GF(256) Shamir quorum math, Ed25519 shredding receipts, and offline SHA-256 audit chains directly inside your browser with zero server calls."
        activeTab="verify"
      />

      <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        <VerifyLabClient />
      </div>
    </div>
  );
}
