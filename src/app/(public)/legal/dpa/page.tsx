import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import type { LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";

export const metadata: Metadata = {
  title: "Data Processing Addendum — Gateward",
  description:
    "Data Processing Addendum governing B2B Controller and Processor responsibilities under zero-knowledge encryption for Gateward.",
};

const SECTIONS: readonly LegalSectionAnchor[] = [
  { id: "scope", label: "1. Scope & Zero-Knowledge Nature" },
  { id: "processor-obligations", label: "2. Processor Obligations" },
  { id: "subprocessors", label: "3. Subprocessors" },
  { id: "security-incidents", label: "4. Security Incidents & Breach" },
  { id: "dsr-deletion", label: "5. Subject Requests & Deletion" },
];

export default function DataProcessingAddendumPage() {
  return (
    <LegalDocumentLayout
      currentSlug="dpa"
      title="Data Processing Addendum"
      badgeLabel="B2B Data Processing Addendum"
      sections={SECTIONS}
    >
      <p>
        This Data Processing Addendum (&ldquo;DPA&rdquo;) forms part of the{" "}
        <Link
          href="/legal/terms"
          className="text-accent underline hover:text-accent-hover"
        >
          Terms of Service
        </Link>{" "}
        between Pineforge Digital LLC (&ldquo;Processor&rdquo;) and the
        business, accounting, legal, or organizational customer
        (&ldquo;Controller&rdquo;) using Gateward&apos;s paid Organization,
        Team, File Request, or Client Room features to process Personal Data
        subject to Applicable Data Protection Laws (including GDPR, UK GDPR, and
        U.S. State Privacy Laws).
      </p>

      <section id="scope" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          1. Scope &amp; Zero-Knowledge Processing Nature
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>1.1 Roles:</strong> Controller determines the purposes and
            means of processing Personal Data uploaded to or requested through
            Gateward. Pineforge Digital acts solely as a Processor on
            Controller&apos;s documented instructions.
          </li>
          <li>
            <strong>1.2 Zero-Knowledge Technical Reality:</strong> Because
            Controller encrypts file payloads client-side before transmission,
            Pineforge Digital processes opaque encrypted ciphertexts without
            access to decryption keys. Pineforge Digital has no technical
            ability to access, alter, or read the underlying contents of
            encrypted files.
          </li>
        </ul>
      </section>

      <section id="processor-obligations" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          2. Processor Obligations
        </h2>
        <p>Pineforge Digital shall:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Process Personal Data (including encrypted ciphertexts and
            account/transfer metadata) solely to provide, secure, and maintain
            the Service in accordance with Controller&apos;s instructions and the
            Terms.
          </li>
          <li>
            Ensure that all personnel and operators with access to system
            metadata are bound by strict written confidentiality obligations.
          </li>
          <li>
            Implement and maintain appropriate technical and organizational
            security measures, including client-side AES-256-GCM / X25519
            cryptography, TLS 1.2+ in transit, role-based access controls, Passkey
            multi-factor enforcement for administrative consoles, hash-chained
            audit logs, and automated threat monitoring (Gateward Sentinel).
          </li>
        </ul>
      </section>

      <section id="subprocessors" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">3. Subprocessors</h2>
        <p>
          Controller provides general written authorization for Pineforge Digital
          to engage the Subprocessors listed in{" "}
          <Link
            href="/legal/privacy#subprocessors"
            className="text-accent underline hover:text-accent-hover"
          >
            Section 4 of the Privacy Policy
          </Link>{" "}
          (Railway, Supabase, Cloudflare, Resend, and Stripe). Pineforge Digital
          shall maintain data protection agreements with each Subprocessor
          imposing obligations no less protective than this DPA and remain
          liable for Subprocessor performance.
        </p>
      </section>

      <section id="security-incidents" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          4. Security Incidents &amp; Breach Notification
        </h2>
        <p>
          Upon becoming aware of a confirmed Personal Data Breach affecting
          unencrypted metadata or system security under Pineforge Digital&apos;s
          control, Pineforge Digital shall notify Controller without undue delay
          (and within 72 hours where feasible) at Controller&apos;s designated
          administrative email, providing known details of the nature of the
          incident, affected metadata categories, and remediation steps taken.
          (Note: Unauthorized access to properly encrypted zero-knowledge
          ciphertexts without compromise of Controller&apos;s client-side
          decryption keys does not expose plaintext contents.)
        </p>
      </section>

      <section id="dsr-deletion" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          5. Data Subject Requests &amp; Deletion Upon Termination
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Pineforge Digital shall reasonably assist Controller in fulfilling
            data subject access, export, or deletion requests regarding account
            or transfer metadata.
          </li>
          <li>
            Upon termination of Controller&apos;s subscription or written
            request, Pineforge Digital shall delete or purge all active encrypted
            objects and account metadata within thirty (30) days, except where
            retention is required by applicable law or immutable organization
            audit-chain integrity (in which case actor identifiers are
            anonymized).
          </li>
        </ul>
      </section>
    </LegalDocumentLayout>
  );
}
