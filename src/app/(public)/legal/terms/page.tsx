import type { Metadata } from "next";
import Link from "next/link";
import { AlertBanner, Badge, Card } from "@/components/ui";

export const metadata: Metadata = {
  title: "Terms of Service — Gateward",
  description:
    "Terms of Service and Acceptable Use Policy for Gateward, operated by Pineforge Digital LLC.",
};

export default function TermsOfServicePage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-12">
      <Card padding="lg" className="sm:p-10">
      <article className="space-y-6">
        <header className="border-b border-border pb-6">
          <Badge variant="accent" size="sm">
            Legal Agreement
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
            Terms of Service &amp; Acceptable Use Policy
          </h1>
          <p className="mt-2 font-mono text-xs text-muted">
            Operated by Pineforge Digital LLC (Wisconsin) · Effective November
            2026
          </p>
        </header>

        <AlertBanner
          variant="warning"
          title="Important Notice: Not a Vault & No HIPAA / No PHI"
        >
          Gateward is an ephemeral encrypted transfer relay, not a permanent
          password manager, cloud drive, or backup archive. Every payload is
          automatically destroyed upon expiration (24 hours default; up to 7 days
          on Free, up to 30 days on Pro and Team). Gateward is{" "}
          <strong>not HIPAA-compliant</strong>, Pineforge Digital LLC does not
          enter into Business Associate Agreements (BAAs), and you are strictly
          prohibited from uploading Protected Health Information (PHI).
        </AlertBanner>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            1. Acceptance &amp; Service Operator
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            By creating an account, clicking &ldquo;I agree&rdquo; during
            signup, initiating a transfer, or accessing any transfer, File
            Request, or Client Room portal on{" "}
            <span className="font-mono text-fg">gateward.dev</span>{" "}
            (&ldquo;Gateward&rdquo;), you agree to be bound by these Terms of
            Service with <strong>Pineforge Digital LLC</strong>, a Wisconsin
            limited liability company.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            2. Ephemeral Lifecycle &amp; Storage Ceilings
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            All encrypted secrets, files, and Client Rooms are temporary by
            design. Outbound private links, inbound File Request submissions,
            direct contact drops, and Client Rooms expire automatically
            according to their configured timer (default 24 hours, minimum 1
            hour, maximum 7 days on Free or 30 days on Pro and Team). Payloads
            marked <em>Delete after viewing</em> are invalidated upon the first
            explicit recipient reveal or at the 7-day ceiling if left unopened.
            Always retain your own independent backup of important files and
            credentials.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            3. Zero-Knowledge Account &amp; Recovery Key Responsibility
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            Because encryption, key derivation, and key wrapping occur strictly
            in your browser, Pineforge Digital LLC cannot read your secrets,
            decrypt files, or recover accounts without either your
            password/passkey or your 256-bit Recovery Key. Safeguard your
            Recovery Key and magic-link{" "}
            <span className="font-mono text-fg">#fragment</span> URLs; lost keys
            result in permanent, irreversible data loss.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            4. Acceptable Use Policy (AUP)
          </h2>
          <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-fg-secondary">
            <li>
              Do not transmit malware, ransomware, exploit kits, stolen
              credentials, or content that violates applicable federal, state,
              or international law.
            </li>
            <li>
              Do not upload Protected Health Information (PHI) subject to HIPAA
              or sensitive regulated medical records.
            </li>
            <li>
              Do not attempt to bypass sliding-window rate limits, Proof-of-Work
              challenges, abuse presigned storage URLs, impersonate another
              organization through misleading B2B portal branding, or disrupt
              platform availability.
            </li>
            <li>
              Pineforge Digital LLC reserves the right to suspend accounts,
              revoke custom branding or domains, or purge storage slots
              reasonably suspected of AUP violations or abuse.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            5. Disclaimer of Warranties (&ldquo;As-Is&rdquo;)
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary uppercase">
            GATEWARD IS PROVIDED ON AN &ldquo;AS-IS&rdquo; AND
            &ldquo;AS-AVAILABLE&rdquo; BASIS WITHOUT WARRANTIES OF ANY KIND,
            EXPRESS OR IMPLIED, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY,
            FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, OR UNINTERRUPTED
            AVAILABILITY.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-semibold text-fg">
            6. Limitation of Liability
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, PINEFORGE DIGITAL
            LLC SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL,
            CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, PROFITS, OR
            REVENUE ARISING OUT OF OR RELATED TO YOUR USE OF GATEWARD. IN NO
            EVENT SHALL PINEFORGE DIGITAL LLC&apos;S AGGREGATE LIABILITY EXCEED
            THE GREATER OF FIFTY U.S. DOLLARS ($50 USD) OR THE FEES PAID BY YOU
            FOR THE SERVICE DURING THE TWELVE (12) MONTHS PRECEDING THE CLAIM.
          </p>
        </section>

        <section className="space-y-2 border-t border-border pt-5">
          <h2 className="text-base font-semibold text-fg">
            7. Governing Law, Contact &amp; Related Policies
          </h2>
          <p className="text-xs leading-relaxed text-fg-secondary">
            These Terms are governed by the laws of the State of Wisconsin,
            without regard to conflict-of-law principles. For support or billing
            inquiries contact{" "}
            <a
              href="mailto:support@gateward.dev"
              className="text-accent underline"
            >
              support@gateward.dev
            </a>
            ; for abuse or security reports contact{" "}
            <a
              href="mailto:security@gateward.dev"
              className="text-accent underline"
            >
              security@gateward.dev
            </a>
            . Please also review our{" "}
            <Link href="/legal/privacy" className="text-accent underline">
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link href="/security" className="text-accent underline">
              Security Architecture
            </Link>
            .
          </p>
        </section>
      </article>
      </Card>
    </div>
  );
}
