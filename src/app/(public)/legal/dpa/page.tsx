import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import type { LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal/config";

export const metadata: Metadata = buildPublicMetadata({
  path: "/legal/dpa",
  title: "Data Processing Addendum | Gateward",
  description:
    "Data Processing Addendum governing B2B Controller and Processor responsibilities under zero-knowledge encryption for Gateward.",
});

const SECTIONS: readonly LegalSectionAnchor[] = [
  { id: "scope", label: "1. Scope & Zero-Knowledge Nature" },
  { id: "processor-obligations", label: "2. Processor Obligations" },
  { id: "subprocessors", label: "3. Subprocessors & Notice" },
  { id: "security-incidents", label: "4. Security Incidents & Breach" },
  { id: "dsr-deletion", label: "5. Subject Requests & Deletion" },
  { id: "audits", label: "6. Audits & Compliance" },
  { id: "international-transfers", label: "7. International Transfers (SCCs)" },
  { id: "ccpa", label: "8. CCPA / CPRA Service Provider" },
  { id: "liability-precedence", label: "9. Liability & Execution" },
  { id: "annex-1", label: "10. Annex I: Details of Processing" },
  { id: "annex-2", label: "11. Annex II: Security Measures" },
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
        subject to Applicable Data Protection Laws (including GDPR, UK GDPR,
        Swiss FADP, and U.S. State Privacy Laws such as the CCPA/CPRA).
      </p>

      <section id="scope" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          1. Scope, Roles &amp; Zero-Knowledge Processing Nature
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
            Controller and its recipients encrypt file payloads and secret notes
            client-side before transmission, Pineforge Digital processes opaque
            encrypted ciphertexts without access to decryption keys. Pineforge
            Digital has no technical ability to access, alter, or read the
            underlying contents of encrypted payloads.
          </li>
          <li>
            <strong>1.3 Excluded Regulated Data:</strong> Unless expressly agreed
            in a separate signed addendum, Controller shall not submit Protected
            Health Information (&ldquo;PHI&rdquo;) governed by HIPAA (Pineforge
            Digital does not execute Business Associate Agreements), PCI-DSS
            cardholder primary account numbers, or ITAR/EAR defense-controlled
            data.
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
            Terms, and immediately notify Controller if an instruction appears to
            infringe Applicable Data Protection Laws.
          </li>
          <li>
            Ensure that all personnel and operators with access to system
            metadata are bound by strict written confidentiality obligations.
          </li>
          <li>
            Implement and maintain appropriate technical and organizational
            security measures as detailed in{" "}
            <a
              href="#annex-2"
              className="text-accent underline hover:text-accent-hover"
            >
              Annex II
            </a>{" "}
            of this DPA.
          </li>
          <li>
            Provide reasonable cooperation to Controller in connection with Data
            Protection Impact Assessments (DPIAs) and prior regulatory
            consultations relating to Gateward.
          </li>
        </ul>
      </section>

      <section id="subprocessors" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          3. Subprocessors &amp; Change Notification
        </h2>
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
          shall maintain written data protection agreements with each
          Subprocessor imposing obligations no less protective than this DPA and
          remain liable for Subprocessor performance.
        </p>
        <p>
          We will notify Organization owners by email at least thirty (30) days
          before authorizing any new Subprocessor. Controller may object in
          writing on reasonable data-protection grounds within fifteen (15) days
          of notice; if we cannot reasonably accommodate the objection,
          Controller may terminate the affected paid subscription prior to the
          change taking effect. When Controller uses Bring Your Own Storage
          (BYOS), Controller&apos;s chosen storage provider is engaged directly
          by Controller and is not a Pineforge Digital Subprocessor.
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
          (and within seventy-two (72) hours where feasible) at Controller&apos;s
          designated administrative email, providing known details of the nature
          of the incident, affected metadata categories, likely consequences, and
          remediation steps taken. Unauthorized access to properly encrypted
          zero-knowledge ciphertexts without compromise of Controller&apos;s
          client-side decryption keys does not expose plaintext contents.
        </p>
      </section>

      <section id="dsr-deletion" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          5. Data Subject Requests &amp; Deletion Upon Termination
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Pineforge Digital provides self-service account export, manual burn
            controls, and Client Folder Close &amp; burn tools, and shall
            reasonably assist Controller in fulfilling data subject access,
            correction, export, or deletion requests regarding account or
            transfer metadata.
          </li>
          <li>
            Upon termination of Controller&apos;s subscription or written
            request, Pineforge Digital shall delete or purge all active encrypted
            objects and account metadata within thirty (30) days, except where
            retention is required by applicable law or immutable organization
            audit-chain integrity (in which case personal actor identifiers are
            anonymized).
          </li>
        </ul>
      </section>

      <section id="audits" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          6. Audit &amp; Compliance Verification Rights
        </h2>
        <p>
          Upon Controller&apos;s written request (no more than once annually),
          Pineforge Digital shall make available relevant security
          documentation, architecture summaries, and offline verification tools
          to demonstrate compliance with this DPA. If Controller or a competent
          supervisory authority reasonably requires further inspection,
          Controller may conduct an audit limited to relevant metadata and
          security controls on at least thirty (30) days&apos; advance written
          notice, during normal business hours, under customary confidentiality
          obligations, and at Controller&apos;s sole expense.
        </p>
      </section>

      <section id="international-transfers" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          7. International Data Transfers (SCCs, UK IDTA &amp; Swiss FADP)
        </h2>
        <p>
          Where the processing of Personal Data under this DPA involves a
          restricted transfer from the EEA, United Kingdom, or Switzerland to
          the United States, the parties incorporate by reference: (a) the
          European Commission Standard Contractual Clauses (Commission
          Implementing Decision (EU) 2021/914), Module Two (Controller to
          Processor), with Clause 7 (Docking Clause) optional, Clause 9(a) Option
          2 (30 days&apos; prior notice), Clause 11 optional language omitted,
          Clause 17 Option 1 (governed by laws of Ireland, or the member state of
          Controller&apos;s establishment), and Clause 18(b) courts of Ireland;
          (b) the UK International Data Transfer Addendum (IDTA); and (c) the
          Swiss Federal Data Protection and Information Commissioner adaptations
          under the revised FADP.
        </p>
      </section>

      <section id="ccpa" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          8. CCPA / CPRA Service Provider Terms
        </h2>
        <p>
          To the extent California Consumer Privacy Act / California Privacy
          Rights Act (&ldquo;CCPA/CPRA&rdquo;) applies, Pineforge Digital acts
          strictly as a &ldquo;Service Provider&rdquo; to Controller and shall
          not: (a) sell or share Personal Information; (b) retain, use, or
          disclose Personal Information outside the direct business relationship
          between Pineforge Digital and Controller or for any purpose other than
          performing the Service; or (c) combine Controller Personal Information
          with data from other sources except as expressly permitted by the
          CCPA/CPRA (such as cross-tenant threat defense under Gateward
          Sentinel).
        </p>
      </section>

      <section id="liability-precedence" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          9. Liability, Precedence &amp; Execution
        </h2>
        <p>
          Each party&apos;s aggregate liability arising out of or related to this
          DPA is subject to the exclusions and limitations of liability set
          forth in Section 9 of the Terms of Service. In the event of any
          conflict between this DPA and the Terms regarding data protection
          obligations, this DPA governs. This DPA takes effect automatically
          for active paid Pro and Team Organizations; customers requiring a
          countersigned PDF copy may request one from{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>

      <section id="annex-1" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          10. Annex I: Details of Processing
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Subject Matter &amp; Duration:</strong> Provision of the
            Gateward zero-knowledge transfer and client exchange Service for the
            duration of Controller&apos;s active subscription plus up to thirty
            (30) days for post-termination purge.
          </li>
          <li>
            <strong>Nature &amp; Purpose:</strong> Encrypted relay storage,
            client intake slot management, email/OTP verification delivery,
            notification dispatch, and tamper-evident audit logging.
          </li>
          <li>
            <strong>Categories of Data Subjects:</strong> Controller&apos;s
            employees, organization administrators, and external clients, guests,
            or recipients invited by Controller.
          </li>
          <li>
            <strong>Categories of Personal Data:</strong> Organization member
            names, work email addresses, Passkey/TOTP metadata, recipient email
            addresses (when notifications or reminders are configured), optional
            signer labels, salted IP hashes (<span className="font-mono text-fg">ip_hash</span>),
            and encrypted ciphertexts whose plaintext contents are unreadable by
            Processor.
          </li>
        </ul>
      </section>

      <section id="annex-2" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          11. Annex II: Technical &amp; Organizational Security Measures
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Client-Side Cryptography:</strong> Native Web Crypto
            AES-256-GCM 5 MiB chunk encryption with chunk-bound AAD, HKDF-SHA-256
            subkey isolation, X25519 asymmetric wrapping, GF(256) Shamir quorum
            splits, and URL <span className="font-mono text-fg">#fragment</span>{" "}
            key isolation never transmitted to servers.
          </li>
          <li>
            <strong>Transport &amp; Application Security:</strong> HTTPS/TLS
            encryption in transit, per-request cryptographic nonce CSP (
            <span className="font-mono text-fg">default-src &apos;none&apos;</span>,{" "}
            <span className="font-mono text-fg">frame-ancestors &apos;none&apos;</span>),
            zero inline HTML scripts/styles, and SSRF validation for webhook and
            BYOS endpoints.
          </li>
          <li>
            <strong>Access Control &amp; Identity:</strong> 600,000-iteration
            PBKDF2 split-key authentication, Argon2id verifier hashing, Passkey
            / TOTP multi-factor enforcement options for Organizations, and step-up
            authentication for administrative actions.
          </li>
          <li>
            <strong>Deletion &amp; Verifiability:</strong> Scheduled TTL
            expiration sweeps, manual Close &amp; burn across folders/rooms,
            automated reminder address scrubbing, SHA-256 hash-chained audit
            logs, and Ed25519-signed shredding receipts.
          </li>
        </ul>
      </section>
    </LegalDocumentLayout>
  );
}
