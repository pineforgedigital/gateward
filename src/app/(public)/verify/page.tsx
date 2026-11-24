import { VerifyLabClient } from "@/components/verify/VerifyLabClient";

export const dynamic = "force-dynamic";

export default function VerifyLabPage() {
  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Zero-Network Cryptographic Inspector Lab
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          Cryptographic Inspector Lab
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
          Inspect Gateward&apos;s native Web Crypto AES-256-GCM encryption,
          Split-Key HKDF derivation, 1-byte AEAD tamper detection, and offline
          SHA-256 audit hash-chain verification directly inside your browser
          with zero server calls.
        </p>
      </section>

      <VerifyLabClient />
    </div>
  );
}
