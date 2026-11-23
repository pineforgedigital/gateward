import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service — Gateward",
  description:
    "Terms of Service and Acceptable Use Policy for Gateward, operated by Pineforge Digital LLC.",
};

export default function TermsOfServicePage() {
  return (
    <article className="space-y-6 rounded-lg border border-border bg-surface p-8 sm:p-10">
      <header className="border-b border-border pb-6">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Legal Agreement
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">
          Terms of Service &amp; Acceptable Use Policy
        </h1>
        <p className="mt-2 font-mono text-xs text-muted">
          Operated by Pineforge Digital LLC (Wisconsin) · Effective November 2026
        </p>
      </header>

      <div className="rounded-md border border-warning/40 bg-warning/10 p-4 text-xs leading-relaxed text-amber-100">
        <p className="font-mono font-semibold text-warning uppercase">
          Important Notice: Not a Vault &amp; No HIPAA / No PHI
        </p>
        <p className="mt-1.5">
          Gateward is an ephemeral encrypted transfer relay, not a permanent
          password manager, cloud drive, or backup archive. Every payload is
          automatically destroyed upon expiration (24 hours default, 7-day hard
          maximum). Gateward is <strong>not HIPAA-compliant</strong>, Pineforge
          Digital LLC does not enter into Business Associate Agreements (BAAs),
          and you are strictly prohibited from uploading Protected Health
          Information (PHI).
        </p>
      </div>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          1. Acceptance &amp; Service Operator
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          By creating an account, clicking &ldquo;I agree&rdquo; during signup,
          initiating a transfer, or accessing any transfer or dropbox portal on{" "}
          <span className="font-mono text-zinc-200">gateward.dev</span>{" "}
          (&ldquo;Gateward&rdquo;), you agree to be bound by these Terms of
          Service with <strong>Pineforge Digital LLC</strong>, a Wisconsin
          limited liability company.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          2. Ephemeral Lifecycle &amp; Storage Ceilings
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          All encrypted secrets and files are temporary by design. Outbound
          magic links, inbound dropbox submissions, and direct contact drops
          expire automatically according to their configured timer (default 24
          hours, minimum 1 hour, hard maximum 7 days). Payloads marked{" "}
          <em>Burn After Viewing</em> are invalidated upon the first explicit
          recipient reveal or at the 7-day ceiling if left unopened. Always retain
          your own independent backup of important files and credentials.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          3. Zero-Knowledge Account &amp; Recovery Key Responsibility
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          Because encryption, key derivation, and key wrapping occur strictly in
          your browser, Pineforge Digital LLC cannot read your secrets, decrypt
          files, or recover accounts without either your password/passkey or your
          256-bit Recovery Key. Safeguard your Recovery Key and magic-link{" "}
          <span className="font-mono text-zinc-200">#fragment</span> URLs; lost
          keys result in permanent, irreversible data loss.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          4. Acceptable Use Policy (AUP)
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-zinc-400">
          <li>
            Do not transmit malware, ransomware, exploit kits, stolen credentials,
            or content that violates applicable federal, state, or international law.
          </li>
          <li>
            Do not upload Protected Health Information (PHI) subject to HIPAA or
            sensitive regulated medical records.
          </li>
          <li>
            Do not attempt to bypass sliding-window rate limits, abuse presigned
            storage URLs, impersonate another organization through misleading B2B
            portal branding, or disrupt platform availability.
          </li>
          <li>
            Pineforge Digital LLC reserves the right to suspend accounts, revoke
            custom branding, or purge storage slots reasonably suspected of AUP
            violations or abuse.
          </li>
        </ul>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          5. Disclaimer of Warranties (&ldquo;As-Is&rdquo;)
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400 uppercase">
          GATEWARD IS PROVIDED ON AN &ldquo;AS-IS&rdquo; AND
          &ldquo;AS-AVAILABLE&rdquo; BASIS WITHOUT WARRANTIES OF ANY KIND,
          EXPRESS OR IMPLIED, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY,
          FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, OR UNINTERRUPTED
          AVAILABILITY.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          6. Limitation of Liability
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, PINEFORGE DIGITAL
          LLC SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL,
          CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, PROFITS, OR
          REVENUE ARISING OUT OF OR RELATED TO YOUR USE OF GATEWARD. IN NO EVENT
          SHALL PINEFORGE DIGITAL LLC&apos;S AGGREGATE LIABILITY EXCEED THE GREATER
          OF FIFTY U.S. DOLLARS ($50 USD) OR THE FEES PAID BY YOU FOR THE SERVICE
          DURING THE TWELVE (12) MONTHS PRECEDING THE CLAIM.
        </p>
      </section>

      <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
        <h2 className="text-base font-semibold text-zinc-100">
          7. Governing Law &amp; Related Policies
        </h2>
        <p className="text-xs leading-relaxed text-zinc-400">
          These Terms are governed by the laws of the State of Wisconsin, without
          regard to conflict-of-law principles. Please also review our{" "}
          <Link
            href="/legal/privacy"
            className="text-accent underline hover:text-emerald-300"
          >
            Privacy Policy
          </Link>{" "}
          and{" "}
          <Link
            href="/security"
            className="text-accent underline hover:text-emerald-300"
          >
            Security Architecture
          </Link>
          .
        </p>
      </section>
    </article>
  );
}
