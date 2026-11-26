import { Badge, Card } from "@/components/ui";
import { VerifyLabClient } from "@/components/verify/VerifyLabClient";

export const dynamic = "force-dynamic";

export default function VerifyLabPage() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-8 px-4 py-10 sm:px-6 sm:py-12">
      <Card padding="lg" className="sm:p-10">
        <Badge variant="accent" size="sm" dot>
          Zero-Network Cryptographic Inspector Lab
        </Badge>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
          Cryptographic Inspector Lab
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-fg-secondary sm:text-base">
          Inspect Gateward&apos;s native Web Crypto AES-256-GCM chunk framing,
          Split-Key HKDF derivation, 1-byte AEAD tamper detection, M-of-N
          GF(256) Shamir quorum math, Ed25519 shredding receipts, and offline
          SHA-256 audit chains directly inside your browser with zero server
          calls.
        </p>
      </Card>

      <VerifyLabClient />
    </div>
  );
}
