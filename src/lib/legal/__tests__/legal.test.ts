import { describe, expect, it } from "vitest";
import { buildStripeCheckoutFormParams } from "@/lib/billing/stripe";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOCUMENTS,
  LEGAL_EFFECTIVE_DATE_DISPLAY,
  LEGAL_ENTITY_NAME,
  LEGAL_LAST_UPDATED_DISPLAY,
  LEGAL_PLATFORM_URL,
  LEGAL_REPORT_ABUSE_MAILTO,
  LEGAL_SECURITY_EMAIL,
  LEGAL_SUPPORT_EMAIL,
  LEGAL_TERMS_VERSION,
  STRIPE_CHECKOUT_LEGAL_NOTICE,
} from "@/lib/legal/config";

describe("Gateward legal config and Stripe checkout legal notices", () => {
  it("defines Pineforge Digital LLC constants and all 5 standardized legal routes", () => {
    expect(LEGAL_ENTITY_NAME).toBe("Pineforge Digital LLC");
    expect(LEGAL_PLATFORM_URL).toBe("https://gateward.dev");
    expect(LEGAL_CONTACT_EMAIL).toBe("contact@gateward.dev");
    expect(LEGAL_SUPPORT_EMAIL).toBe("support@gateward.dev");
    expect(LEGAL_SECURITY_EMAIL).toBe("security@gateward.dev");
    expect(LEGAL_REPORT_ABUSE_MAILTO).toBe(
      "mailto:security@gateward.dev?subject=Gateward%20Abuse%20Report",
    );
    expect(LEGAL_LAST_UPDATED_DISPLAY).toBe("December 2, 2026");
    expect(LEGAL_TERMS_VERSION).toBe("2026-12-02");
    expect(LEGAL_EFFECTIVE_DATE_DISPLAY).toBe("[Insert Launch Date]");

    expect(LEGAL_DOCUMENTS.map((d) => d.href)).toEqual([
      "/legal/terms",
      "/legal/privacy",
      "/legal/acceptable-use",
      "/legal/dpa",
      "/legal/refunds",
    ]);
  });

  it("attaches automatic renewal / non-refundable checkout notice and terms version to Stripe Checkout params", () => {
    const form = buildStripeCheckoutFormParams({
      priceId: "price_pro_monthly",
      userId: "11111111-1111-4111-8111-111111111111",
      targetTier: "pro",
      origin: "https://gateward.dev",
      billingCustomerId: null,
      customerEmail: "alice@example.com",
    });

    expect(form.get("custom_text[submit][message]")).toBe(
      STRIPE_CHECKOUT_LEGAL_NOTICE,
    );
    expect(form.get("custom_text[submit][message]")).toContain(
      "Subscriptions renew automatically until canceled in Account Billing Settings; non-refundable once billed.",
    );
    expect(form.get("metadata[terms_version]")).toBe("2026-12-02");
  });
});
