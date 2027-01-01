import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import Link from "next/link";
import { LegalDocumentLayout } from "@/components/legal/LegalDocumentLayout";
import type { LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";
import { LEGAL_CONTACT_EMAIL, LEGAL_PLATFORM_URL } from "@/lib/legal/config";

export const metadata: Metadata = buildPublicMetadata({
  path: "/legal/refunds",
  title: "Refund & Cancellation Policy | Gateward",
  description:
    "Subscription auto-renewal, self-service cancellation, upgrades, downgrades, and refund terms for Gateward.",
});

const SECTIONS: readonly LegalSectionAnchor[] = [
  { id: "auto-renewal", label: "1. Automatic Renewal & Cycles" },
  { id: "how-to-cancel", label: "2. How to Cancel" },
  { id: "upgrades-downgrades", label: "3. Upgrades & Downgrades" },
  { id: "refund-policy", label: "4. Refund Policy" },
  { id: "failed-payments", label: "5. Failed Payments" },
  { id: "chargebacks", label: "6. Chargebacks & Disputes" },
  { id: "processing", label: "7. How Refunds Are Processed" },
  { id: "contact", label: "8. Contact" },
];

export default function RefundAndCancellationPolicyPage() {
  return (
    <LegalDocumentLayout
      currentSlug="refunds"
      title="Refund & Cancellation Policy"
      badgeLabel="Billing & Refund Policy"
      sections={SECTIONS}
    >
      <p>
        This Refund &amp; Cancellation Policy governs all paid subscriptions and
        purchases on Gateward (
        <a
          href={LEGAL_PLATFORM_URL}
          className="text-accent underline hover:text-accent-hover"
        >
          {LEGAL_PLATFORM_URL}
        </a>
        ), operated by Pineforge Digital LLC (&ldquo;Pineforge Digital,&rdquo;
        &ldquo;we,&rdquo; &ldquo;us,&rdquo; or &ldquo;our&rdquo;). By
        purchasing a paid plan (such as Pro or Team), you agree to the terms
        below in addition to our{" "}
        <Link
          href="/legal/terms"
          className="text-accent underline hover:text-accent-hover"
        >
          Terms of Service
        </Link>
        .
      </p>

      <section id="auto-renewal" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          1. Automatic Renewal &amp; Billing Cycles
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Recurring Billing:</strong> Paid subscriptions are billed in
            advance on a recurring monthly or annual cycle, depending on the plan
            selected at checkout.
          </li>
          <li>
            <strong>Automatic Renewal:</strong> Your subscription will
            automatically renew at the end of each billing cycle at the
            then-current subscription rate unless you cancel before the renewal
            date.
          </li>
          <li>
            <strong>Renewal Reminders (Annual Plans):</strong> For annual
            subscriptions, we will send an email reminder to your account email
            address at least 15 days prior to your renewal date detailing the
            upcoming charge and how to cancel.
          </li>
        </ul>
      </section>

      <section id="how-to-cancel" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          2. How to Cancel Your Subscription
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Self-Service Cancellation:</strong> You may cancel your
            subscription at any time directly through your{" "}
            <Link
              href="/app/billing"
              className="text-accent underline hover:text-accent-hover"
            >
              Account Billing Settings
            </Link>{" "}
            (via the Stripe Customer Portal). If you are unable to access the
            billing portal, you may request cancellation by emailing{" "}
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-accent underline hover:text-accent-hover"
            >
              {LEGAL_CONTACT_EMAIL}
            </a>{" "}
            from your registered account email at least 24 hours before your
            scheduled renewal.
          </li>
          <li>
            <strong>When Cancellation Takes Effect:</strong> Canceling stops
            future automatic renewals. You will retain full access to your paid
            plan features and storage limits until the end of your current paid
            billing period, after which your account will automatically
            downgrade to the Free tier.
          </li>
          <li>
            <strong>Effect of Downgrade on Existing &amp; New Items:</strong>{" "}
            Existing encrypted transfers, File Requests, and Client Rooms
            continue running until their scheduled expiration or manual burn.
            However, creating new outbound links, File Requests, Client Rooms,
            or Client Folders is capped at Free tier allowances until active counts
            and payload sizes fit within Free tier limits, and you are
            responsible for downloading any files you wish to keep before their
            expiration timer completes.
          </li>
        </ul>
      </section>

      <section id="upgrades-downgrades" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          3. Plan Upgrades &amp; Downgrades
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Upgrades &amp; Extra Team Seats:</strong> If you upgrade to a
            higher-tier plan or add extra Team seats (+$9/extra seat per month)
            mid-cycle, the change takes effect immediately and Stripe charges a
            prorated amount covering the remainder of your current billing cycle.
          </li>
          <li>
            <strong>Downgrades, Seat Reductions &amp; Price Changes:</strong>{" "}
            If you downgrade to a lower-tier paid plan or remove extra Team seats,
            the change takes effect at the start of your next billing cycle. We
            do not issue partial refunds or credits for the remaining days of a
            higher-tier or extra-seat cycle. We will provide at least thirty (30)
            days&apos; advance email notice before any recurring subscription
            price increase takes effect.
          </li>
        </ul>
      </section>

      <section id="refund-policy" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">4. Refund Policy</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>General No-Refund Rule:</strong> Because Gateward provisions
            immediate access to encrypted storage, bandwidth, and zero-knowledge
            infrastructure upon purchase, all subscription payments are
            non-refundable once a billing period begins, and we do not provide
            refunds or credits for partial months, unused time, or unused
            storage quotas.
          </li>
          <li>
            <strong>Exceptions Where Refunds Are Granted:</strong> We will issue
            a full or appropriate refund in the following limited circumstances:
            <ol className="mt-2 list-decimal space-y-1.5 pl-5">
              <li>
                <strong>Duplicate Charges or Billing Errors:</strong> You were
                charged twice for the same subscription or billed incorrectly due
                to a technical error on our side.
              </li>
              <li>
                <strong>Extended Service Outage:</strong> A verified, prolonged
                outage of Gateward&apos;s core infrastructure prevented you from
                accessing the Service for more than 48 consecutive hours, and you
                request a prorated credit or refund within seven (7) days of the
                outage.
              </li>
              <li>
                <strong>Statutory Consumer Rights:</strong> Where you reside in
                a jurisdiction (such as the European Union or United Kingdom)
                that grants mandatory statutory cancellation or cooling-off
                rights that cannot be waived by contract, to the extent
                applicable to digital services.
              </li>
            </ol>
          </li>
          <li>
            <strong>Account Terminations for Violations:</strong> If your account
            is suspended or terminated for violating our{" "}
            <Link
              href="/legal/terms"
              className="text-accent underline hover:text-accent-hover"
            >
              Terms of Service
            </Link>{" "}
            or{" "}
            <Link
              href="/legal/acceptable-use"
              className="text-accent underline hover:text-accent-hover"
            >
              Acceptable Use Policy
            </Link>{" "}
            (including abuse, malware distribution, or platform attacks), you
            forfeit any remaining paid time and are not eligible for a refund.
          </li>
        </ul>
      </section>

      <section id="failed-payments" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          5. Failed Payments &amp; Involuntary Cancellation
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            If a scheduled renewal payment fails, Stripe will automatically retry
            the charge over a grace period and notify you by email to update
            your payment method.
          </li>
          <li>
            If payment cannot be collected after the retry period, your
            subscription will be canceled and your account will downgrade to the
            Free tier.
          </li>
        </ul>
      </section>

      <section id="chargebacks" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          6. Chargebacks &amp; Payment Disputes
        </h2>
        <p>
          If you notice an unfamiliar charge or billing issue, please contact us
          first at{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>{" "}
          before filing a dispute or chargeback with your bank or card issuer.
          Filing an unsubstantiated chargeback for a valid, authorized
          subscription may result in immediate account suspension while the
          dispute is investigated.
        </p>
      </section>

      <section id="processing" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">
          7. How Refunds Are Processed
        </h2>
        <p>
          Approved refunds are issued back to the original payment method via
          Stripe. While Pineforge Digital submits approved refunds immediately,
          your bank or card issuer typically takes 5 to 10 business days to post
          the credit to your statement.
        </p>
      </section>

      <section id="contact" className="scroll-mt-24 space-y-2.5">
        <h2 className="text-base font-semibold text-fg">8. Contact</h2>
        <p>
          For all billing, cancellation, or refund questions, contact Pineforge
          Digital LLC at{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-accent underline hover:text-accent-hover"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>{" "}
          with your account email, invoice or payment date, and a brief
          description of your request.
        </p>
      </section>
    </LegalDocumentLayout>
  );
}
