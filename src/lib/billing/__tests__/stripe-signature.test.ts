import { describe, expect, it } from "vitest";
import {
  parseStripeSignatureHeader,
  signStripeWebhookPayload,
  STRIPE_SIGNATURE_TOLERANCE_SECONDS,
  verifyStripeWebhookSignature,
} from "@/lib/billing/stripe-signature";

const SECRET = "whsec_test_stripe_signing_secret_0123456789abcdef";
const RAW_BODY = JSON.stringify({
  id: "evt_123456789",
  type: "checkout.session.completed",
  data: { object: { id: "cs_test_1" } },
});

describe("Stripe Webhook HMAC-SHA-256 signature verification", () => {
  it("verifies valid Stripe-Signature headers and multi-v1 secret rotation headers", async () => {
    const nowSec = 1_795_521_600;
    const signed = await signStripeWebhookPayload(SECRET, RAW_BODY, nowSec);
    const ok = await verifyStripeWebhookSignature(SECRET, RAW_BODY, signed.header, {
      nowSec: nowSec + 30,
    });
    expect(ok.ok).toBe(true);

    // Multi-v1 rotation header: old stale signature + new active signature
    const rotatedHeader = `t=${nowSec},v1=${"0".repeat(64)},v1=${signed.signatureHex}`;
    const rotatedOk = await verifyStripeWebhookSignature(
      SECRET,
      RAW_BODY,
      rotatedHeader,
      { nowSec },
    );
    expect(rotatedOk.ok).toBe(true);
  });

  it("rejects tampered body, wrong secret, stale timestamps (>300s), and missing/malformed headers", async () => {
    const nowSec = 1_795_521_600;
    const signed = await signStripeWebhookPayload(SECRET, RAW_BODY, nowSec);

    // Tampered body
    const tampered = await verifyStripeWebhookSignature(
      SECRET,
      `${RAW_BODY} `,
      signed.header,
      { nowSec },
    );
    expect(tampered.ok).toBe(false);

    // Wrong secret
    const wrongSecret = await verifyStripeWebhookSignature(
      "whsec_wrong",
      RAW_BODY,
      signed.header,
      { nowSec },
    );
    expect(wrongSecret.ok).toBe(false);

    // Stale >300s timestamp
    const stale = await verifyStripeWebhookSignature(
      SECRET,
      RAW_BODY,
      signed.header,
      { nowSec: nowSec + STRIPE_SIGNATURE_TOLERANCE_SECONDS + 1 },
    );
    expect(stale.ok).toBe(false);

    // Future >300s skew
    const futureSkew = await verifyStripeWebhookSignature(
      SECRET,
      RAW_BODY,
      signed.header,
      { nowSec: nowSec - STRIPE_SIGNATURE_TOLERANCE_SECONDS - 1 },
    );
    expect(futureSkew.ok).toBe(false);

    // Missing/malformed headers
    expect(parseStripeSignatureHeader(null)).toBeNull();
    expect(parseStripeSignatureHeader("t=abc,v1=xyz")).toBeNull();
    expect(
      (await verifyStripeWebhookSignature(SECRET, RAW_BODY, undefined, { nowSec })).ok,
    ).toBe(false);
  });
});
