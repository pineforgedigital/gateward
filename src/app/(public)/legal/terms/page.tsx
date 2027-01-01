import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import type { LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_MAILING_ADDRESS_DISPLAY,
  LEGAL_PLATFORM_URL,
} from "@/lib/legal/config";

export const metadata: Metadata = buildPublicMetadata({
  path: "/legal/terms",
  title: "Terms of Service | Gateward",
  description:
    "Terms of Service governing access to and use of the Gateward zero-knowledge platform operated by Pineforge Digital LLC.",
});

const SECTIONS: readonly LegalSectionAnchor[] = [
  { id: "eligibility", label: "1. Eligibility & Account Registration" },
  { id: "zero-knowledge", label: "2. Zero-Knowledge & Keys" },
  { id: "billing", label: "3. Subscriptions, Billing & Limits" },
  { id: "aup", label: "4. Acceptable Use Policy" },
  { id: "sentinel", label: "5. Gateward Sentinel & Enforcement" },
  { id: "ip", label: "6. Intellectual Property Rights" },
  { id: "dmca", label: "7. DMCA & Abuse Reporting" },
  { id: "warranties", label: "8. Disclaimer of Warranties" },
  { id: "liability", label: "9. Limitation of Liability" },
  { id: "indemnification", label: "10. Indemnification" },
  { id: "governing-law", label: "11. Governing Law & Arbitration" },
  { id: "modifications", label: "12. Modifications & General" },
];

export default function TermsOfServicePage() {
  return (
    <LegalDocumentLayout
      currentSlug="terms"
      title="Terms of Service"
      badgeLabel="Legal Agreement"
      sections={SECTIONS}
    >
      <div className="space-y-4">
        <p>
          These Terms of Service (&ldquo;Terms&rdquo;) constitute a legally
          binding agreement between you (&ldquo;User,&rdquo; &ldquo;you,&rdquo;
          or &ldquo;your&rdquo;) and Pineforge Digital LLC, a Wisconsin limited
          liability company (&ldquo;Pineforge Digital,&rdquo; &ldquo;we,&rdquo;
          &ldquo;us,&rdquo; or &ldquo;our&rdquo;), governing your access to and
          use of the Gateward platform, including the website located at{" "}
          <a
            href={LEGAL_PLATFORM_URL}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_PLATFORM_URL}
          </a>
          , web applications, APIs, CLI tools, custom domains, and related
          services (collectively, the &ldquo;Service&rdquo;).
        </p>
        <p className="font-medium text-fg">
          BY CREATING AN ACCOUNT, ACCESSING, OR USING THE SERVICE, YOU AGREE TO
          BE BOUND BY THESE TERMS. IF YOU ARE ENTERING INTO THESE TERMS ON
          BEHALF OF A COMPANY, FIRM, OR OTHER LEGAL ENTITY
          (&ldquo;Organization&rdquo;), YOU REPRESENT THAT YOU HAVE THE
          AUTHORITY TO BIND SUCH ENTITY TO THESE TERMS. IF YOU DO NOT AGREE TO
          THESE TERMS, DO NOT ACCESS OR USE THE SERVICE.
        </p>
      </div>

      <section id="eligibility" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          1. Eligibility and Account Registration
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>1.1 Age Requirement:</strong> You must be at least 18 years
            old (or the age of legal majority in your jurisdiction) to register
            for an Account or enter into these Terms.
          </li>
          <li>
            <strong>1.2 Accurate Information:</strong> To create an Account, you
            must provide your truthful first name, last name, and a valid email
            address, and complete our email verification process. You agree to
            keep your account information accurate and up to date.
          </li>
          <li>
            <strong>1.3 Account Security &amp; Multi-Factor Authentication:</strong>{" "}
            You are solely responsible for maintaining the confidentiality of
            your password, Passkeys, Time-Based One-Time Password
            (&ldquo;TOTP&rdquo;) authenticator credentials, recovery codes, and
            API keys (<span className="font-mono text-fg">gw_live_*</span>). You
            agree to notify us immediately at{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>{" "}
            if you suspect unauthorized access to your Account. Pineforge Digital
            is not liable for any loss or damage arising from your failure to
            safeguard your credentials.
          </li>
          <li>
            <strong>1.4 Accountless Recipients &amp; Guests:</strong> Any person
            who accesses an encrypted transfer link (<span className="font-mono text-fg">/d/[id]</span>),
            submits files to a File Request (<span className="font-mono text-fg">/u/[id]</span>),
            participates in a Client Room (<span className="font-mono text-fg">/r/[id]</span>),
            or visits a Branded Firm Portal (<span className="font-mono text-fg">/p/[slug]</span>)
            without creating an account agrees to be bound by these Terms and
            our Acceptable Use Policy as a Guest or Recipient.
          </li>
          <li>
            <strong>1.5 Organization Accounts &amp; Admin Authority:</strong>{" "}
            When you create or join an Organization workspace (such as on the
            Team plan), the Organization Owner and designated administrators
            control organization-owned Client Folders, security policy
            enforcement (such as mandatory Passkey/TOTP MFA or TTL caps), custom
            domains, custom storage buckets, branded portals, and member access.
            Administrators may suspend or remove your Organization membership,
            and Organization-level security policies automatically override less
            restrictive personal defaults for shared workflows.
          </li>
        </ul>
      </section>

      <section id="zero-knowledge" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          2. Zero-Knowledge Architecture &amp; Irrecoverable Keys
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>2.1 Client-Side Encryption:</strong> Gateward is engineered
            as a zero-knowledge encrypted file-transfer and collaboration
            platform. Encryption and decryption of file payloads, secrets, and
            private keys occur locally on your device. Decryption keys (including
            URL <span className="font-mono text-fg">#fragment</span> keys and
            wrapped private keys) are never transmitted to or stored in
            plaintext on Pineforge Digital&apos;s servers.
          </li>
          <li>
            <strong>2.2 No Password or Key Recovery:</strong> YOU ACKNOWLEDGE AND
            AGREE THAT PINEFORGE DIGITAL LLC HAS NO TECHNICAL ABILITY TO DECRYPT
            YOUR FILES, VIEW YOUR SECRETS, OR RECOVER LOST PASSWORDS, PRIVATE
            KEYS, OR ENCRYPTION LINKS. If you lose your password and do not
            possess valid recovery credentials, or if you lose the decryption
            link to a transfer, your data is permanently and mathematically
            irrecoverable. Pineforge Digital bears zero liability for data
            rendered inaccessible due to lost credentials or keys.
          </li>
          <li>
            <strong>2.3 No HIPAA Compliance &amp; Regulated Data Exclusion:</strong>{" "}
            GATEWARD IS NOT A HIPAA-COMPLIANT PLATFORM, AND PINEFORGE DIGITAL LLC
            DOES NOT ACT AS A BUSINESS ASSOCIATE OR SIGN BUSINESS ASSOCIATE
            AGREEMENTS (&ldquo;BAAs&rdquo;). You agree not to upload, store,
            request, or transmit Protected Health Information (&ldquo;PHI&rdquo;)
            subject to the Health Insurance Portability and Accountability Act
            (&ldquo;HIPAA&rdquo;), payment card primary account numbers governed
            by PCI-DSS, or technical data controlled under ITAR or EAR export
            regulations.
          </li>
          <li>
            <strong>2.4 Sign-Off Receipts &amp; Compliance Packs Disclaimer:</strong>{" "}
            Ed25519 shredding receipts, Sign-Off Receipts, visual signature
            stamps, hash-chained audit logs, and Auditor Compliance Packs verify
            cryptographic integrity and recorded platform events strictly at the
            time of issuance. Pineforge Digital LLC does not provide legal, tax,
            or compliance advice and does not warrant that platform receipts or
            signature stamps satisfy statutory electronic signature formalities
            (such as ESIGN, UETA, or eIDAS) where independent legal verification
            is required.
          </li>
        </ul>
      </section>

      <section id="billing" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          3. Subscriptions, Billing, and Usage Limits
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>3.1 Plans and Tiers:</strong> We offer Free and paid
            subscription tiers (such as Pro and Team), subject to the storage
            quotas, transfer size limits, retention windows (e.g., up to 30 days
            on paid plans, or custom configured windows), and feature caps
            published on our{" "}
            <Link
              href="/pricing"
              className="text-accent underline hover:text-accent-hover"
            >
              pricing page
            </Link>
            .
          </li>
          <li>
            <strong>3.2 Payment Processing &amp; Price Changes:</strong> Paid
            subscriptions are billed in advance on a recurring monthly or annual
            basis through our third-party payment processor, Stripe (including
            Team base seats and any added extra seats, billed at the published
            per-seat rate). By providing a payment method, you authorize us and
            Stripe to charge all applicable subscription fees and taxes. We may
            change recurring subscription pricing upon at least thirty (30)
            days&apos; advance notice by email or within the Service before your
            next renewal period.
          </li>
          <li>
            <strong>3.3 Automatic Renewal &amp; Cancellation:</strong>{" "}
            Subscriptions automatically renew at the end of each billing cycle
            unless canceled prior to renewal through your account billing
            settings, governed by our{" "}
            <Link
              href="/legal/refunds"
              className="text-accent underline hover:text-accent-hover"
            >
              Refund &amp; Cancellation Policy (/legal/refunds)
            </Link>
            . Cancellations take effect at the end of the current paid billing
            period. Except where required by applicable law or expressly stated
            in our Refund &amp; Cancellation Policy, all fees are
            non-refundable, and we do not provide prorated refunds for partial
            billing periods or unused storage.
          </li>
          <li>
            <strong>3.4 Bring Your Own Storage (BYOS):</strong> If your plan
            allows you to connect external S3-compatible object storage
            (&ldquo;BYOS&rdquo;), you are solely responsible for configuring,
            securing, paying for, and maintaining your external storage provider.
            Pineforge Digital is not responsible for availability, data loss, or
            third-party fees incurred on your BYOS infrastructure.
          </li>
          <li>
            <strong>3.5 Custom Domains, Branded Portals, Webhooks, API &amp; CLI:</strong>{" "}
            If you configure a verified custom domain, Branded Firm Portal logo
            or styling, webhook endpoint, developer API key, or CLI integration,
            you represent that you own or have legal authority to use the
            associated domain name and trademarks, and you are responsible for
            securing your API credentials and receiving webhook infrastructure.
            We reserve the right to disable custom domains, webhooks, or API keys
            that fail security checks, target restricted internal networks
            (SSRF), or facilitate abuse.
          </li>
        </ul>
      </section>

      <section id="aup" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          4. Acceptable Use Policy (Incorporation)
        </h2>
        <p>
          Your use of the Service is strictly governed by our Acceptable Use
          Policy (&ldquo;AUP&rdquo;) available at{" "}
          <Link
            href="/legal/acceptable-use"
            className="text-accent underline hover:text-accent-hover"
          >
            /legal/acceptable-use
          </Link>
          , which is incorporated herein by reference. You may not use Gateward
          to store, transmit, or distribute unlawful, infringing, malicious, or
          abusive material.
        </p>
      </section>

      <section id="sentinel" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          5. Automated Defense (&ldquo;Gateward Sentinel&rdquo;) &amp; Enforcement
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>5.1 Behavioral Metadata Monitoring:</strong> To protect the
            Service against abuse, bot networks, denial-of-wallet storage
            attacks, brute-force attempts, and phishing distribution, Pineforge
            Digital operates automated metadata-only threat detection systems
            (&ldquo;Gateward Sentinel&rdquo;). Gateward Sentinel evaluates
            non-content operational signals (such as upload/abandonment ratios,
            rate-limit triggers, authentication failures, and abuse reports)
            without decrypting user payloads.
          </li>
          <li>
            <strong>5.2 Suspension, Quarantine, and Termination:</strong> We
            reserve the right, in our sole discretion and with or without prior
            notice, to throttle rate limits, increase Proof-of-Work challenges,
            temporarily quarantine transfers, permanently burn/purge flagged
            ciphertexts, revoke API keys, or suspend or terminate any Account or
            IP address that violates these Terms, triggers high-risk security
            thresholds, or receives credible abuse or legal takedown notices.
          </li>
        </ul>
      </section>

      <section id="ip" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          6. Intellectual Property Rights
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>6.1 Your Content:</strong> As between you and Pineforge
            Digital, you retain all ownership and intellectual property rights in
            the data and files you encrypt and transmit through the Service
            (&ldquo;User Content&rdquo;). You grant Pineforge Digital a limited,
            worldwide, non-exclusive, royalty-free license solely to store,
            transmit, route, back up, and delete your encrypted ciphertexts as
            necessary to operate and secure the Service.
          </li>
          <li>
            <strong>6.2 Our Intellectual Property:</strong> The Gateward platform,
            software, source code, cryptographic implementations, UI designs,
            trademarks, logos, and documentation are the exclusive property of
            Pineforge Digital LLC and its licensors, protected by United States
            and international copyright, trademark, and trade secret laws.
          </li>
          <li>
            <strong>6.3 Feedback:</strong> If you submit suggestions, bug
            reports, or feature ideas regarding the Service (&ldquo;Feedback&rdquo;),
            you grant Pineforge Digital LLC a perpetual, irrevocable,
            worldwide, royalty-free license to use and incorporate such Feedback
            without restriction or compensation.
          </li>
        </ul>
      </section>

      <section id="dmca" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          7. Digital Millennium Copyright Act (DMCA) &amp; Abuse Reporting
        </h2>
        <p>
          Pineforge Digital respects intellectual property rights and complies
          with the safe harbor provisions of the Digital Millennium Copyright Act
          (17 U.S.C. § 512). Because we cannot inspect encrypted files, we act
          expeditiously upon receiving valid takedown notices identifying
          specific transfer or portal URLs (
          <span className="font-mono text-fg">https://gateward.dev/...</span>).
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>7.1 Submitting a Notice:</strong> Copyright owners or their
            authorized agents may submit a written DMCA notice via our reporting
            portal at{" "}
            <span className="font-mono text-fg">
              https://gateward.dev/report
            </span>{" "}
            or by email to{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>{" "}
            containing: (a) identification of the copyrighted work claimed to be
            infringed; (b) the exact Gateward URL (target_kind and UUID) of the
            allegedly infringing transfer; (c) your contact information; (d) a
            statement of good-faith belief that the use is unauthorized; and (e)
            a statement under penalty of perjury that the information is accurate
            and you are authorized to act on behalf of the owner, accompanied by
            your physical or electronic signature.
          </li>
          <li>
            <strong>7.2 Repeat Infringers:</strong> We maintain a strict policy
            of terminating, in appropriate circumstances, Accounts of users who
            are repeat infringers.
          </li>
          <li>
            <strong>7.3 Counter-Notification Procedure (17 U.S.C. § 512(g)):</strong>{" "}
            If you believe a transfer or File Request was disabled by mistake or
            misidentification, you may submit a written counter-notification to
            our Designated Copyright Agent containing: (a) your physical or
            electronic signature; (b) identification of the material removed and
            its former transfer or portal UUID; (c) a statement under penalty of
            perjury that you have a good-faith belief the removal resulted from
            mistake or misidentification; and (d) your name, address, telephone
            number, and consent to the jurisdiction of the Federal District Court
            for the Eastern District of Wisconsin (or your judicial district if
            inside the United States) and acceptance of service of process from
            the original complainant.
          </li>
          <li>
            <strong>7.4 Designated Copyright Agent:</strong> DMCA notices and
            counter-notifications should be directed to: Designated Copyright
            Agent, Pineforge Digital LLC, {LEGAL_MAILING_ADDRESS_DISPLAY};
            Email:{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>{" "}
            (Subject line: DMCA Notice).
          </li>
        </ul>
      </section>

      <section id="warranties" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          8. Disclaimer of Warranties
        </h2>
        <p>
          THE SERVICE IS PROVIDED ON AN &ldquo;AS IS&rdquo; AND &ldquo;AS
          AVAILABLE&rdquo; BASIS WITHOUT WARRANTIES OF ANY KIND, WHETHER
          EXPRESS, IMPLIED, OR STATUTORY. TO THE MAXIMUM EXTENT PERMITTED BY
          APPLICABLE LAW, PINEFORGE DIGITAL LLC DISCLAIMS ALL IMPLIED WARRANTIES
          OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND
          NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL BE
          UNINTERRUPTED, ERROR-FREE, OR COMPLETELY IMMUNE FROM CYBERATTACKS, OR
          THAT DATA WILL NOT BE LOST DUE TO THIRD-PARTY INFRASTRUCTURE OUTAGES
          OR USER KEY LOSS.
        </p>
      </section>

      <section id="liability" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          9. Limitation of Liability
        </h2>
        <p>
          TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, IN NO EVENT SHALL
          PINEFORGE DIGITAL LLC, ITS MEMBERS, MANAGERS, OFFICERS, EMPLOYEES, OR
          CONTRACTORS BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL,
          CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF PROFITS,
          REVENUE, DATA, GOODWILL, OR BUSINESS INTERRUPTION ARISING OUT OF OR
          RELATED TO YOUR USE OF THE SERVICE, EVEN IF ADVISED OF THE POSSIBILITY
          OF SUCH DAMAGES.
        </p>
        <p>
          IN NO EVENT SHALL PINEFORGE DIGITAL LLC&apos;S AGGREGATE LIABILITY
          ARISING OUT OF OR RELATING TO THESE TERMS OR THE SERVICE EXCEED THE
          GREATER OF: (A) THE TOTAL AMOUNT PAID BY YOU TO PINEFORGE DIGITAL LLC
          FOR THE SERVICE DURING THE TWELVE (12) MONTHS IMMEDIATELY PRECEDING
          THE EVENT GIVING RISE TO LIABILITY, OR (B) ONE HUNDRED U.S. DOLLARS
          ($100.00).
        </p>
      </section>

      <section id="indemnification" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          10. Indemnification
        </h2>
        <p>
          You agree to defend, indemnify, and hold harmless Pineforge Digital
          LLC and its members, managers, officers, and agents from and against
          any and all claims, damages, obligations, losses, liabilities, costs,
          and expenses (including reasonable attorneys&apos; fees) arising from:
          (a) your use of or access to the Service; (b) your User Content or any
          files transmitted through your links, File Requests, or Client Rooms;
          (c) your violation of these Terms or any applicable law; or (d) your
          violation of any third-party right, including intellectual property or
          privacy rights.
        </p>
      </section>

      <section id="governing-law" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          11. Governing Law, Dispute Resolution &amp; Arbitration
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>11.1 Governing Law:</strong> These Terms shall be governed
            by and construed in accordance with the laws of the State of
            Wisconsin, without regard to its conflict-of-law principles.
          </li>
          <li>
            <strong>11.2 Informal Resolution:</strong> Before filing any claim,
            you agree to contact us at{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>{" "}
            and attempt in good faith to resolve the dispute informally for at
            least thirty (30) days.
          </li>
          <li>
            <strong>11.3 Binding Arbitration &amp; Class Action Waiver:</strong>{" "}
            Any dispute, claim, or controversy arising out of or relating to
            these Terms or the Service that cannot be resolved informally shall
            be settled by binding individual arbitration administered by the
            American Arbitration Association (&ldquo;AAA&rdquo;) under its
            Commercial or Consumer Arbitration Rules, held in Kenosha County,
            Wisconsin (or via videoconference). YOU AND PINEFORGE DIGITAL LLC
            AGREE THAT EACH MAY BRING CLAIMS AGAINST THE OTHER ONLY IN AN
            INDIVIDUAL CAPACITY AND NOT AS A PLAINTIFF OR CLASS MEMBER IN ANY
            PURPORTED CLASS, COLLECTIVE, OR REPRESENTATIVE ACTION. Either party
            may bring an individual action in small claims court in Kenosha
            County, Wisconsin, or seek injunctive relief in court to prevent
            unauthorized use or abuse of the Service.
          </li>
          <li>
            <strong>11.4 30-Day Arbitration Opt-Out:</strong> You may opt out of
            binding individual arbitration and the class action waiver by emailing{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>{" "}
            with your account email and a clear written opt-out statement within
            thirty (30) days of first creating an Account or accepting these
            Terms. If you opt out, disputes remain governed by Wisconsin law and
            must be brought exclusively in state or federal courts serving Kenosha
            County, Wisconsin.
          </li>
        </ul>
      </section>

      <section id="modifications" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          12. Modifications &amp; General Provisions
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>12.1 Modifications:</strong> We may update these Terms from
            time to time. Material changes will be notified via email or
            prominent notice within the Service at least fourteen (14) days
            prior to taking effect. Your continued use of the Service after the
            effective date constitutes acceptance of the revised Terms.
          </li>
          <li>
            <strong>12.2 Export Control &amp; Sanctions Compliance:</strong> You
            may not access or use the Service in violation of United States
            export laws or economic sanctions administered by OFAC, and you
            represent that you are not located in a sanctioned jurisdiction or on
            any restricted-party list.
          </li>
          <li>
            <strong>12.3 Assignment:</strong> You may not assign these Terms
            without our prior written consent. Pineforge Digital LLC may freely
            assign these Terms in connection with a merger, acquisition,
            corporate reorganization, or sale of substantially all assets.
          </li>
          <li>
            <strong>12.4 Force Majeure:</strong> Neither party is liable for
            delays or failures caused by events beyond reasonable control,
            including upstream cloud or network failures, natural disasters,
            war, strikes, or government actions.
          </li>
          <li>
            <strong>12.5 Severability &amp; No Waiver:</strong> If any provision
            of these Terms is held unenforceable, that provision is limited to
            the minimum extent necessary and all other provisions remain in full
            force. Failure to enforce any right is not a waiver of that right.
          </li>
          <li>
            <strong>12.6 Survival &amp; Entire Agreement:</strong> Sections
            concerning zero-knowledge disclaimers, intellectual property,
            warranties, limitation of liability, indemnification, and dispute
            resolution survive termination. These Terms, together with the{" "}
            <Link
              href="/legal/privacy"
              className="text-accent underline hover:text-accent-hover"
            >
              Privacy Policy
            </Link>
            ,{" "}
            <Link
              href="/legal/acceptable-use"
              className="text-accent underline hover:text-accent-hover"
            >
              Acceptable Use Policy
            </Link>
            ,{" "}
            <Link
              href="/legal/refunds"
              className="text-accent underline hover:text-accent-hover"
            >
              Refund &amp; Cancellation Policy
            </Link>
            , and{" "}
            <Link
              href="/legal/dpa"
              className="text-accent underline hover:text-accent-hover"
            >
              Data Processing Addendum
            </Link>{" "}
            (where applicable), constitute the entire agreement between you and
            Pineforge Digital LLC.
          </li>
        </ul>
      </section>
    </LegalDocumentLayout>
  );
}
