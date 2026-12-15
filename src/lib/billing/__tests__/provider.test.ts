import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BillingNotConfiguredError,
  getBillingProvider,
  isDevBillingSimulatorEnabled,
  isFreeOpenBetaEnabled,
} from "@/lib/billing/provider";
import {
  getStripePriceIdForTier,
  mapStripePriceIdToPlanTier,
} from "@/lib/billing/stripe";

const TRACKED_ENV_KEYS = [
  "NODE_ENV",
  "ENABLE_DEV_BILLING_SIMULATOR",
  "BILLING_OPEN_BETA_MODE",
  "STRIPE_SECRET_KEY",
  "STRIPE_PRICE_PRO",
  "STRIPE_PRICE_TEAM",
  "STRIPE_WEBHOOK_SECRET",
] as const;

describe("Billing provider production fail-closed guard", () => {
  const savedEnv: Partial<Record<(typeof TRACKED_ENV_KEYS)[number], string>> = {};

  beforeEach(() => {
    for (const key of TRACKED_ENV_KEYS) {
      savedEnv[key] = process.env[key];
    }
  });

  afterEach(() => {
    for (const key of TRACKED_ENV_KEYS) {
      const val = savedEnv[key];
      if (val === undefined) {
        delete (process.env as Record<string, string | undefined>)[key];
      } else {
        (process.env as Record<string, string | undefined>)[key] = val;
      }
    }
  });

  it("refuses free checkout or plan switches in production when Stripe is unconfigured and simulator is disabled", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.ENABLE_DEV_BILLING_SIMULATOR = "false";
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_PRICE_PRO;
    delete process.env.STRIPE_PRICE_TEAM;
    delete process.env.STRIPE_WEBHOOK_SECRET;

    expect(isDevBillingSimulatorEnabled()).toBe(false);
    const provider = getBillingProvider();
    expect(provider.isDevSimulator).toBe(true);
    expect(provider.providerName).toBe("unconfigured");

    await expect(
      provider.createCheckoutSession("user-1", "team", "monthly"),
    ).rejects.toMatchObject({
      name: "Error",
      code: "BILLING_NOT_CONFIGURED",
    });

    await expect(
      provider.createCheckoutSession("user-1", "pro", "annual"),
    ).rejects.toBeInstanceOf(BillingNotConfiguredError);

    expect(provider.switchPlanDev).toBeDefined();
    await expect(
      provider.switchPlanDev!("user-1", "team"),
    ).rejects.toBeInstanceOf(BillingNotConfiguredError);
  });

  it("allows dev billing simulator in test/non-production or when explicitly enabled", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.ENABLE_DEV_BILLING_SIMULATOR = "false";
    expect(isDevBillingSimulatorEnabled()).toBe(true);

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.ENABLE_DEV_BILLING_SIMULATOR = "true";
    expect(isDevBillingSimulatorEnabled()).toBe(true);
  });

  it("maps both monthly and annual Stripe price IDs accurately", () => {
    const env = {
      STRIPE_PRICE_PRO: "price_pro_monthly",
      STRIPE_PRICE_PRO_ANNUAL: "price_pro_annual",
      STRIPE_PRICE_TEAM: "price_team_monthly",
      STRIPE_PRICE_TEAM_ANNUAL: "price_team_annual",
    };

    expect(getStripePriceIdForTier("pro", env, "monthly")).toBe("price_pro_monthly");
    expect(getStripePriceIdForTier("pro", env, "annual")).toBe("price_pro_annual");
    expect(getStripePriceIdForTier("team", env, "monthly")).toBe("price_team_monthly");
    expect(getStripePriceIdForTier("team", env, "annual")).toBe("price_team_annual");

    expect(mapStripePriceIdToPlanTier("price_pro_annual", env)).toBe("pro");
    expect(mapStripePriceIdToPlanTier("price_team_annual", env)).toBe("team");
    expect(mapStripePriceIdToPlanTier("price_pro_monthly", env)).toBe("pro");
  });

  it("enforces BILLING_OPEN_BETA_MODE cleanly and turns off when Stripe is live in production", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    delete process.env.BILLING_OPEN_BETA_MODE;
    expect(isFreeOpenBetaEnabled()).toBe(false);

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.ENABLE_DEV_BILLING_SIMULATOR = "false";
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_PRICE_PRO;
    delete process.env.STRIPE_PRICE_TEAM;
    expect(isFreeOpenBetaEnabled()).toBe(true);

    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    process.env.STRIPE_PRICE_PRO = "price_pro";
    process.env.STRIPE_PRICE_TEAM = "price_team";
    expect(isFreeOpenBetaEnabled()).toBe(false);
    expect(getBillingProvider().providerName).toBe("stripe");

    process.env.BILLING_OPEN_BETA_MODE = "true";
    expect(isFreeOpenBetaEnabled()).toBe(true);
    const betaProvider = getBillingProvider();
    expect(betaProvider.providerName).toBe("unconfigured");
    await expect(
      betaProvider.createCheckoutSession("user-1", "pro", "monthly"),
    ).rejects.toBeInstanceOf(BillingNotConfiguredError);
  });
});
