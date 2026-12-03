import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BillingNotConfiguredError,
  getBillingProvider,
  isDevBillingSimulatorEnabled,
} from "@/lib/billing/provider";

const TRACKED_ENV_KEYS = [
  "NODE_ENV",
  "ENABLE_DEV_BILLING_SIMULATOR",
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
});
