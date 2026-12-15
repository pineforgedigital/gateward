import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BillingActionError,
  buildSubscriptionChangeFormParams,
  getStripeBillingCapabilities,
  parseStripeSubscriptionDetails,
} from "@/lib/billing/stripe";

const ENV_FIXTURE = {
  STRIPE_PRICE_PRO: "price_pro_monthly",
  STRIPE_PRICE_PRO_ANNUAL: "price_pro_annual",
  STRIPE_PRICE_TEAM: "price_team_monthly",
  STRIPE_PRICE_TEAM_ANNUAL: "price_team_annual",
  STRIPE_PRICE_TEAM_EXTRA_SEAT: "price_team_extra_monthly",
};

const TRACKED_ENV_KEYS = Object.keys(ENV_FIXTURE) as Array<keyof typeof ENV_FIXTURE>;

describe("Stripe subscription management helpers", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of TRACKED_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      process.env[key] = ENV_FIXTURE[key];
    }
  });

  afterEach(() => {
    for (const key of TRACKED_ENV_KEYS) {
      const val = savedEnv[key];
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  });

  it("parses subscription details with top-level period end, extra seats, and payment method", () => {
    const details = parseStripeSubscriptionDetails(
      {
        id: "sub_team_123",
        status: "active",
        currency: "usd",
        current_period_end: 1797200000,
        cancel_at_period_end: true,
        cancel_at: 1797200000,
        default_payment_method: {
          card: {
            brand: "visa",
            last4: "4242",
            exp_month: 8,
            exp_year: 2028,
          },
        },
        items: {
          data: [
            {
              id: "si_base",
              quantity: 1,
              price: {
                id: "price_team_monthly",
                unit_amount: 2900,
                currency: "usd",
                recurring: { interval: "month" },
              },
            },
            {
              id: "si_extra",
              quantity: 2,
              price: {
                id: "price_team_extra_monthly",
                unit_amount: 900,
                currency: "usd",
                recurring: { interval: "month" },
              },
            },
          ],
        },
      },
      ENV_FIXTURE,
    );

    expect(details).toEqual({
      subscriptionId: "sub_team_123",
      status: "active",
      tier: "team",
      interval: "monthly",
      extraSeats: 2,
      currentPeriodEnd: new Date(1797200000 * 1000).toISOString(),
      cancelAtPeriodEnd: true,
      cancelAt: new Date(1797200000 * 1000).toISOString(),
      totalAmountCents: 4700,
      currency: "usd",
      paymentMethod: {
        brand: "visa",
        last4: "4242",
        expMonth: 8,
        expYear: 2028,
      },
    });
  });

  it("supports Stripe 2025+ item-level current_period_end and annual Pro interval", () => {
    const details = parseStripeSubscriptionDetails(
      {
        id: "sub_pro_annual_456",
        status: "active",
        cancel_at_period_end: false,
        items: {
          data: [
            {
              id: "si_pro_yr",
              quantity: 1,
              current_period_end: 1800000000,
              price: {
                id: "price_pro_annual",
                unit_amount: 12000,
                currency: "usd",
                recurring: { interval: "year" },
              },
            },
          ],
        },
      },
      ENV_FIXTURE,
    );

    expect(details.tier).toBe("pro");
    expect(details.interval).toBe("annual");
    expect(details.extraSeats).toBe(0);
    expect(details.currentPeriodEnd).toBe(
      new Date(1800000000 * 1000).toISOString(),
    );
    expect(details.totalAmountCents).toBe(12000);
    expect(details.paymentMethod).toBeNull();
  });

  it("builds Pro -> Team upgrade params with new extra seats item and resumes cancel", () => {
    const form = buildSubscriptionChangeFormParams({
      currentItems: [
        { id: "si_pro", priceId: "price_pro_monthly", quantity: 1 },
      ],
      targetTier: "team",
      targetBasePriceId: "price_team_monthly",
      targetExtraSeats: 2,
      extraSeatPriceId: "price_team_extra_monthly",
      userId: "user-abc",
      resumeIfCanceling: true,
      env: ENV_FIXTURE,
    });

    expect(form.get("items[0][id]")).toBe("si_pro");
    expect(form.get("items[0][price]")).toBe("price_team_monthly");
    expect(form.get("items[0][quantity]")).toBe("1");
    expect(form.get("items[1][id]")).toBeNull();
    expect(form.get("items[1][price]")).toBe("price_team_extra_monthly");
    expect(form.get("items[1][quantity]")).toBe("2");
    expect(form.get("cancel_at_period_end")).toBe("false");
    expect(form.get("metadata[target_tier]")).toBe("team");
    expect(form.get("metadata[extra_seats]")).toBe("2");
  });

  it("deletes extra-seat subscription item on Team -> Pro downgrade and on 0 extra seats", () => {
    const downgradeForm = buildSubscriptionChangeFormParams({
      currentItems: [
        { id: "si_team", priceId: "price_team_monthly", quantity: 1 },
        { id: "si_extra", priceId: "price_team_extra_monthly", quantity: 3 },
      ],
      targetTier: "pro",
      targetBasePriceId: "price_pro_monthly",
      targetExtraSeats: 3,
      extraSeatPriceId: null,
      userId: "user-abc",
      env: ENV_FIXTURE,
    });

    expect(downgradeForm.get("items[0][id]")).toBe("si_team");
    expect(downgradeForm.get("items[0][price]")).toBe("price_pro_monthly");
    expect(downgradeForm.get("items[1][id]")).toBe("si_extra");
    expect(downgradeForm.get("items[1][deleted]")).toBe("true");
    expect(downgradeForm.get("metadata[extra_seats]")).toBe("0");

    const zeroSeatsForm = buildSubscriptionChangeFormParams({
      currentItems: [
        { id: "si_team", priceId: "price_team_monthly", quantity: 1 },
        { id: "si_extra", priceId: "price_team_extra_monthly", quantity: 2 },
      ],
      targetTier: "team",
      targetBasePriceId: "price_team_monthly",
      targetExtraSeats: 0,
      extraSeatPriceId: null,
      userId: "user-abc",
      env: ENV_FIXTURE,
    });

    expect(zeroSeatsForm.get("items[1][id]")).toBe("si_extra");
    expect(zeroSeatsForm.get("items[1][deleted]")).toBe("true");

    const updateSeatsForm = buildSubscriptionChangeFormParams({
      currentItems: [
        { id: "si_team", priceId: "price_team_monthly", quantity: 1 },
        { id: "si_extra", priceId: "price_team_extra_monthly", quantity: 2 },
      ],
      targetTier: "team",
      targetBasePriceId: "price_team_monthly",
      targetExtraSeats: 5,
      extraSeatPriceId: "price_team_extra_monthly",
      userId: "user-abc",
      env: ENV_FIXTURE,
    });

    expect(updateSeatsForm.get("items[1][id]")).toBe("si_extra");
    expect(updateSeatsForm.get("items[1][price]")).toBe(
      "price_team_extra_monthly",
    );
    expect(updateSeatsForm.get("items[1][quantity]")).toBe("5");
  });

  it("throws BillingActionError if extra seats are requested without extra seat price configured", () => {
    expect(() =>
      buildSubscriptionChangeFormParams({
        currentItems: [
          { id: "si_team", priceId: "price_team_monthly", quantity: 1 },
        ],
        targetTier: "team",
        targetBasePriceId: "price_team_monthly",
        targetExtraSeats: 2,
        extraSeatPriceId: null,
        userId: "user-abc",
        env: ENV_FIXTURE,
      }),
    ).toThrow(BillingActionError);
  });

  it("reports Stripe billing capabilities cleanly from environment variables", () => {
    expect(getStripeBillingCapabilities({})).toEqual({
      proAnnualAvailable: false,
      teamAnnualAvailable: false,
      teamExtraSeatAvailable: false,
    });

    expect(
      getStripeBillingCapabilities({
        STRIPE_PRICE_PRO_ANNUAL: "price_pro_yr",
        STRIPE_PRICE_TEAM_EXTRA_SEAT: "price_seat",
      }),
    ).toEqual({
      proAnnualAvailable: true,
      teamAnnualAvailable: false,
      teamExtraSeatAvailable: true,
    });
  });
});
