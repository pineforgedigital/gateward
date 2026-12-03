import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import type { LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";
import { LEGAL_CONTACT_EMAIL, LEGAL_PLATFORM_URL } from "@/lib/legal/config";

export const metadata: Metadata = {
  title: "Privacy Policy — Gateward",
  description:
    "What Gateward cannot see due to zero-knowledge encryption, what minimal operational metadata we process, subprocessors, retention, and privacy rights.",
};

const SECTIONS: readonly LegalSectionAnchor[] = [
  { id: "zero-knowledge-boundary", label: "1. Zero-Knowledge Boundary" },
  { id: "information-collected", label: "2. Information We Collect" },
  { id: "how-we-use", label: "3. How We Use Information" },
  { id: "subprocessors", label: "4. Subprocessors & Infrastructure" },
  { id: "retention", label: "5. Retention & Deletion" },
  { id: "rights", label: "6. Your Privacy Rights" },
  { id: "children", label: "7. Children's Privacy" },
  { id: "contact", label: "8. Contact Information" },
];

export default function PrivacyPolicyPage() {
  return (
    <LegalDocumentLayout
      currentSlug="privacy"
      title="Privacy Policy"
      badgeLabel="Zero-Knowledge & Data Minimization"
      sections={SECTIONS}
    >
      <p>
        Pineforge Digital LLC (&ldquo;Pineforge Digital,&rdquo; &ldquo;we,&rdquo;
        &ldquo;us,&rdquo; or &ldquo;our&rdquo;) built Gateward (
        <a
          href={LEGAL_PLATFORM_URL}
          className="text-accent underline hover:text-accent-hover"
        >
          {LEGAL_PLATFORM_URL}
        </a>
        ) on the principle that your files and secrets belong strictly to you.
        This Privacy Policy explains what information we cannot see due to
        zero-knowledge encryption, what operational metadata we do collect to run
        and secure the Service, and how we handle your data.
      </p>

      <section id="zero-knowledge-boundary" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          1. Zero-Knowledge Boundary (What We Cannot See)
        </h2>
        <p>
          Because Gateward encrypts payloads locally on your device before
          upload:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            We cannot read or access the contents of your uploaded files, Quick
            Secrets, File Request submissions, or Client Room items.
          </li>
          <li>
            We cannot see plaintext file names or folder names that are
            encrypted client-side.
          </li>
          <li>
            We do not store your plaintext account password or URL decryption{" "}
            <span className="font-mono text-fg">#fragment</span> keys.
          </li>
        </ul>
      </section>

      <section id="information-collected" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          2. Information We Collect
        </h2>
        <p>
          To authenticate users, enforce quotas, process payments, and defend
          against abuse, we collect the following categories of personal and
          operational metadata:
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>2.1 Account &amp; Profile Records:</strong> First Name and
            Last Name (collected during signup and stored on your account
            record), email address and email verification status (
            <span className="font-mono text-fg">email_verified_at</span>),
            short-lived Argon2id-hashed signup verification OTPs and single-use
            verification tokens (automatically pruned after consumption or
            10–15 minute expiration), cryptographic password verifier (derived
            client-side; never your plaintext password), public X25519 keys,
            wrapped private keys, WebAuthn Passkey public credentials, TOTP MFA
            configuration metadata, organization memberships, roles, custom
            domain hostnames, and BYOS endpoint configuration metadata.
          </li>
          <li>
            <strong>2.2 Transfer &amp; Collaboration Metadata:</strong> Resource
            UUIDs, creation timestamps, expiration/TTL settings (24-hour default
            on Quick Secrets, up to 7 days on Free, or up to 30 days on Pro and
            Team plans), burn-after-view flags, download counts, encrypted byte
            sizes, PIN/OTP protection flags (never plaintext PINs), File Request
            titles, intake field prompts and checklist slot labels (while client
            uploads and intake responses remain end-to-end encrypted), temporary
            auto-chase reminder recipient email addresses (automatically scrubbed
            upon fulfillment, cancellation, or expiration), optional recipient
            signer labels and attestation timestamps/audit hashes, and
            metadata-only operational search visibility for verified internal
            operators responding to abuse or support requests.
          </li>
          <li>
            <strong>2.3 Security, Session &amp; Sentinel Telemetry:</strong>{" "}
            Cryptographically hashed IP addresses (
            <span className="font-mono text-fg">ip_hash</span>),
            browser/user-agent family strings, session timestamps (
            <span className="font-mono text-fg">last_seen_at</span>), rate-limit
            counters, Proof-of-Work verification logs, and behavioral risk scores
            generated by Gateward Sentinel.
          </li>
          <li>
            <strong>2.4 Billing &amp; Payment Records:</strong> Subscription tier,
            Stripe customer ID (<span className="font-mono text-fg">cus_*</span>
            ), subscription status, and billing event logs. Full credit card
            numbers are collected and processed directly by Stripe and never touch
            Pineforge Digital&apos;s servers.
          </li>
          <li>
            <strong>2.5 Abuse &amp; Support Reports (/report):</strong> Target
            resource identifiers (with client-side{" "}
            <span className="font-mono text-fg">#fragment</span> decryption keys
            stripped prior to transmission), report category, optional reporter
            contact email, and resolution notes.
          </li>
        </ul>
      </section>

      <section id="how-we-use" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          3. How We Use Information
        </h2>
        <p>We use collected metadata strictly to:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Provide, maintain, and deliver encrypted transfers, File Requests,
            Client Rooms, and notifications.
          </li>
          <li>
            Authenticate logins, verify signup OTPs, and enforce subscription
            quotas and TTL expiration/reaper purges.
          </li>
          <li>
            Detect, investigate, and block spam, malware distribution,
            brute-force attacks, and platform abuse via Gateward Sentinel.
          </li>
          <li>
            Process subscription billing, prevent fraud, and comply with legal
            obligations.
          </li>
        </ul>
        <p>
          We do not sell, rent, or trade your personal information, and we do
          not use third-party advertising trackers or behavioral ad networks.
        </p>
      </section>

      <section id="subprocessors" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          4. Subprocessors &amp; Infrastructure Providers
        </h2>
        <p>
          We rely on trusted infrastructure providers to operate Gateward, bound
          by contractual confidentiality and data protection obligations:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Railway</strong> (Application &amp; background worker
            hosting — United States)
          </li>
          <li>
            <strong>Supabase</strong> (Managed PostgreSQL database hosting —
            United States)
          </li>
          <li>
            <strong>Cloudflare (R2 &amp; DNS/Edge)</strong> (Encrypted
            ciphertext object storage &amp; edge security — Global/United States)
          </li>
          <li>
            <strong>Resend</strong> (Transactional email delivery for OTPs,
            notifications, and alerts — United States)
          </li>
          <li>
            <strong>Stripe</strong> (Subscription billing and payment processing
            — United States)
          </li>
        </ul>
      </section>

      <section id="retention" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          5. Data Retention &amp; Cryptographic Deletion
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Encrypted Payloads:</strong> Automatically deleted and
            purged from Cloudflare R2 storage upon expiration (ranging from
            immediate burn-after-view up to 30 days depending on plan settings)
            or manual burn by the sender or an administrator.
          </li>
          <li>
            <strong>Account &amp; Audit Metadata:</strong> Retained while your
            Account remains active. Upon Account deletion, personal profile
            records and active sessions are deleted, while immutable cryptographic
            audit-chain records (required for organization compliance integrity)
            are anonymized by decoupling personal user references.
          </li>
          <li>
            <strong>Security &amp; Operational Logs:</strong> Short-lived
            tokens, OTPs, rate-limit buckets, and expired sessions are
            automatically pruned on a recurring schedule.
          </li>
        </ul>
      </section>

      <section id="rights" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          6. Your Privacy Rights
        </h2>
        <p>
          Depending on your jurisdiction (including the GDPR/UK GDPR and U.S.
          state privacy laws such as the CCPA/CPRA), you have the right to:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Access &amp; Export:</strong> Request a machine-readable JSON
            export of your account and operational metadata.
          </li>
          <li>
            <strong>Correction:</strong> Update your first name, last name, or
            account settings.
          </li>
          <li>
            <strong>Deletion:</strong> Delete your Account and associated stored
            files at any time.
          </li>
          <li>
            <strong>Objection / Restriction:</strong> Contact us regarding
            automated security flags or processing inquiries.
          </li>
        </ul>
        <p>
          To exercise any privacy right, contact{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>
          . Business customers can also review our{" "}
          <Link
            href="/legal/dpa"
            className="text-accent underline hover:text-accent-hover"
          >
            Data Processing Addendum
          </Link>
          .
        </p>
      </section>

      <section id="children" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          7. Children&apos;s Privacy
        </h2>
        <p>
          Gateward is not directed to individuals under 18 years of age, and we
          do not knowingly collect personal information from minors. If we learn
          that an individual under 18 has created an Account, we will terminate
          the Account and purge associated data.
        </p>
      </section>

      <section id="contact" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          8. Contact Information
        </h2>
        <div className="rounded-lg border border-border bg-surface-subtle p-4 text-xs text-fg-secondary">
          <p className="font-semibold text-fg">Pineforge Digital LLC</p>
          <p className="mt-1">
            Attn: Privacy &amp; Legal (
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>
            )
          </p>
          <p className="mt-0.5">Wisconsin, United States</p>
        </div>
      </section>
    </LegalDocumentLayout>
  );
}
