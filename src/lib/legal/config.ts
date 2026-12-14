export interface LegalDocumentMeta {
  readonly slug: "terms" | "privacy" | "acceptable-use" | "dpa" | "refunds";
  readonly href: string;
  readonly title: string;
  readonly shortTitle: string;
  readonly summary: string;
}

export const LEGAL_ENTITY_NAME = "Pineforge Digital LLC";
export const LEGAL_ENTITY_JURISDICTION =
  "a Wisconsin limited liability company";
export const LEGAL_MAILING_ADDRESS_DISPLAY =
  "21700 107th ST, Bristol, WI 53104, United States";
export const LEGAL_PLATFORM_NAME = "Gateward";
export const LEGAL_PLATFORM_URL = "https://gateward.dev";
export const LEGAL_CONTACT_EMAIL = "contact@gateward.dev";
export const LEGAL_SUPPORT_EMAIL = "support@gateward.dev";
export const LEGAL_SECURITY_EMAIL = "security@gateward.dev";
export const LEGAL_REPORT_ABUSE_MAILTO =
  "mailto:security@gateward.dev?subject=Gateward%20Abuse%20Report";
export const LEGAL_LAST_UPDATED_DISPLAY = "December 2, 2026";
export const LEGAL_TERMS_VERSION = "2026-12-02";

/**
 * Effective date for all Gateward legal agreements.
 */
export const LEGAL_EFFECTIVE_DATE_DISPLAY = "December 2, 2026";

export const STRIPE_CHECKOUT_LEGAL_NOTICE =
  "Subscriptions renew automatically until canceled in Account Billing Settings; non-refundable once billed. See our Refund & Cancellation Policy.";

export const LEGAL_DOCUMENTS: readonly LegalDocumentMeta[] = [
  {
    slug: "terms",
    href: "/legal/terms",
    title: "Terms of Service",
    shortTitle: "Terms of Service",
    summary: "Account eligibility, zero-knowledge boundaries, billing, DMCA, and arbitration.",
  },
  {
    slug: "privacy",
    href: "/legal/privacy",
    title: "Privacy Policy",
    shortTitle: "Privacy Policy",
    summary: "What Gateward cannot see, minimal operational metadata, subprocessors, and retention.",
  },
  {
    slug: "acceptable-use",
    href: "/legal/acceptable-use",
    title: "Acceptable Use Policy",
    shortTitle: "Acceptable Use Policy",
    summary: "Prohibited content, malware, phishing, and platform security abuse rules.",
  },
  {
    slug: "dpa",
    href: "/legal/dpa",
    title: "Data Processing Addendum",
    shortTitle: "Data Processing Addendum",
    summary: "Controller/processor obligations, security controls, subprocessors, and breach notice.",
  },
  {
    slug: "refunds",
    href: "/legal/refunds",
    title: "Refund & Cancellation Policy",
    shortTitle: "Refund & Cancellation Policy",
    summary: "Auto-renewal terms, self-service cancellation, upgrades, downgrades, and refund exceptions.",
  },
] as const;
