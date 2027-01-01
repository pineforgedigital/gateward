import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import type { LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";
import { LEGAL_CONTACT_EMAIL, LEGAL_SECURITY_EMAIL } from "@/lib/legal/config";

export const metadata: Metadata = buildPublicMetadata({
  path: "/legal/acceptable-use",
  title: "Acceptable Use Policy | Gateward",
  description:
    "Prohibited conduct and platform security rules for the Gateward platform operated by Pineforge Digital LLC.",
});

const SECTIONS: readonly LegalSectionAnchor[] = [
  { id: "csam", label: "1. CSAM & Child Exploitation" },
  { id: "malware", label: "2. Malware & Exploit Payloads" },
  { id: "phishing", label: "3. Phishing, Fraud & Impersonation" },
  { id: "illegal-goods", label: "4. Illegal Goods & Violence" },
  { id: "intimate-doxxing", label: "5. Non-Consensual & Doxxing" },
  { id: "ip-infringement", label: "6. IP Infringement" },
  { id: "platform-abuse", label: "7. Platform & Infrastructure Abuse" },
  { id: "regulated-data", label: "8. Prohibited Regulated Data" },
  { id: "spam", label: "9. Unsolicited Messaging & Spam" },
  { id: "enforcement", label: "10. Reporting & Enforcement" },
];

export default function AcceptableUsePolicyPage() {
  return (
    <LegalDocumentLayout
      currentSlug="acceptable-use"
      title="Acceptable Use Policy"
      badgeLabel="Acceptable Use Policy"
      sections={SECTIONS}
    >
      <div className="space-y-4">
        <p>
          This Acceptable Use Policy (&ldquo;AUP&rdquo;) defines prohibited
          conduct on the Gateward platform operated by Pineforge Digital LLC.
          Violation of this AUP may result in immediate deletion/burning of
          encrypted resources, IP blocking, account suspension, and reporting to
          law enforcement where required by law.
        </p>
        <p className="font-medium text-fg">
          You agree not to use Gateward to upload, store, share, request, or
          distribute:
        </p>
      </div>

      <section id="csam" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          1. Child Sexual Abuse Material (CSAM) or Exploitation
        </h2>
        <p>
          Any material depicting, promoting, or facilitating the sexual
          exploitation or abuse of minors. Pineforge Digital has zero tolerance
          for CSAM and cooperates fully with the National Center for Missing
          &amp; Exploited Children (NCMEC) and law enforcement.
        </p>
      </section>

      <section id="malware" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          2. Malware, Ransomware &amp; Exploit Payloads
        </h2>
        <p>
          Viruses, trojans, worms, ransomware, spyware, command-and-control
          payloads, credential harvesters, or tools designed to compromise
          computer systems or networks.
        </p>
      </section>

      <section id="phishing" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          3. Phishing, Fraud &amp; Impersonation
        </h2>
        <p>
          Fake login pages, deceptive invoices, identity-theft kits, or
          transfers designed to impersonate banks, government agencies, or
          third-party brands.
        </p>
      </section>

      <section id="illegal-goods" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          4. Illegal Goods, Terrorism &amp; Violence
        </h2>
        <p>
          Content promoting terrorism, violent extremism, human trafficking,
          illegal weapons/narcotics trafficking, or credible threats of physical
          harm.
        </p>
      </section>

      <section id="intimate-doxxing" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          5. Non-Consensual Intimate Imagery &amp; Doxxing
        </h2>
        <p>
          Private intimate images shared without explicit consent, or personally
          identifiable information (such as SSNs, medical records, or financial
          credentials) distributed unlawfully to harass or extort.
        </p>
      </section>

      <section id="ip-infringement" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          6. Intellectual Property Infringement
        </h2>
        <p>
          Pirated software, copyrighted media, cracked license keys, or
          proprietary trade secrets that you do not have the legal right to
          distribute.
        </p>
      </section>

      <section id="platform-abuse" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          7. Platform &amp; Infrastructure Abuse
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Conducting &ldquo;Denial-of-Wallet&rdquo; attacks, repeatedly
            initiating abandoned multipart uploads, or probing presigned storage
            URLs.
          </li>
          <li>
            Automated account farming, disposable-email signups to evade Free
            tier quotas, or scraping public transfer UUIDs.
          </li>
          <li>
            Attempting Server-Side Request Forgery (SSRF) via webhooks or BYOS
            endpoints, replaying Proof-of-Work challenges, or probing{" "}
            <span className="font-mono text-fg">/operator</span> administrative
            routes.
          </li>
          <li>
            Bypassing rate limits, brute-forcing transfer PINs/OTPs, or running
            unauthorized vulnerability scans without prior written permission
            from Pineforge Digital LLC.
          </li>
        </ul>
      </section>

      <section id="regulated-data" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          8. Prohibited Regulated Data (HIPAA PHI &amp; Restricted Records)
        </h2>
        <p>
          Gateward is not a HIPAA-compliant service and Pineforge Digital LLC
          does not sign Business Associate Agreements. You may not upload,
          request, store, or transmit Protected Health Information (PHI) subject
          to HIPAA, raw payment card numbers governed by PCI-DSS, or defense
          technical data controlled under ITAR or EAR.
        </p>
      </section>

      <section id="spam" className="scroll-mt-24 space-y-2">
        <h2 className="text-base font-semibold text-fg">
          9. Unsolicited Bulk Messaging &amp; Automated Reminder Abuse
        </h2>
        <p>
          Features such as Bulk Client Dispatch (CSV), outbound email
          notifications, and File Request automated expiry reminders may only be
          sent to recipients with whom you have an existing relationship or clear
          consent. Sending unsolicited commercial email, phishing lures, or spam
          in violation of CAN-SPAM, CASL, GDPR, or similar laws is strictly
          prohibited.
        </p>
      </section>

      <section id="enforcement" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          10. Security Research, Reporting &amp; Enforcement
        </h2>
        <p>
          Suspected abusive links, phishing transfers, or AUP violations can be
          submitted metadata-only via{" "}
          <Link
            href="/report"
            className="text-accent underline hover:text-accent-hover"
          >
            /report
          </Link>{" "}
          (which strips <span className="font-mono text-fg">#fragment</span> keys
          locally before transmission) or emailed to{" "}
          <a
            href={`mailto:${LEGAL_SECURITY_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_SECURITY_EMAIL}
          </a>
          . Good-faith security researchers should coordinate responsible
          disclosure via{" "}
          <a
            href={`mailto:${LEGAL_SECURITY_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_SECURITY_EMAIL}
          </a>{" "}
          and review{" "}
          <span className="font-mono text-fg">/.well-known/security.txt</span>{" "}
          before testing. If you believe an automated or manual enforcement action
          was taken in error, contact{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </LegalDocumentLayout>
  );
}
