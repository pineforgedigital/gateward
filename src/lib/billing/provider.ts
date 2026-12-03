import { isStripeConfigured, StripeBillingProvider } from "@/lib/billing/stripe";
import { query } from "@/lib/db";
import {
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";

export interface BillingSubscriptionStatus {
  readonly planTier: PlanTier;
  readonly planUpdatedAt: string;
  readonly billingCustomerId: string | null;
  readonly billingSubscriptionId: string | null;
  readonly providerName: string;
  readonly devSimulatorEnabled: boolean;
}

export interface BillingProvider {
  readonly providerName: string;
  readonly isDevSimulator: boolean;
  getSubscriptionStatus(userId: string): Promise<BillingSubscriptionStatus>;
  createCheckoutSession(
    userId: string,
    targetTier: PlanTier,
    interval: "monthly" | "annual",
  ): Promise<{ checkoutUrl: string | null; mode: "dev_simulator" | "external" }>;
  createPortalSession?(
    userId: string,
    returnUrl?: string,
  ): Promise<{ portalUrl: string }>;
  switchPlanDev?(
    userId: string,
    targetTier: PlanTier,
  ): Promise<BillingSubscriptionStatus>;
}

export class BillingNotConfiguredError extends Error {
  readonly code = "BILLING_NOT_CONFIGURED";
}

/**
 * Returns true only in non-production environments or when explicitly opted in
 * via ENABLE_DEV_BILLING_SIMULATOR=true. Fails closed in production by default.
 */
export function isDevBillingSimulatorEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NODE_ENV !== "production") {
    return true;
  }
  return env.ENABLE_DEV_BILLING_SIMULATOR?.trim().toLowerCase() === "true";
}

interface UserBillingRow {
  plan_tier: string;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
  plan_updated_at: Date;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
}

class LocalDevBillingProvider implements BillingProvider {
  readonly isDevSimulator = true;

  get providerName(): string {
    return isDevBillingSimulatorEnabled()
      ? "local_dev_simulator"
      : "unconfigured";
  }

  async getSubscriptionStatus(
    userId: string,
  ): Promise<BillingSubscriptionStatus> {
    const res = await query<UserBillingRow>(
      `SELECT plan_tier, plan_override_tier, plan_override_expires_at, plan_updated_at, billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error("Account not found for billing status lookup.");
    }

    return {
      planTier: resolveEffectivePlanTier(
        row.plan_tier,
        row.plan_override_tier,
        row.plan_override_expires_at,
      ),
      planUpdatedAt: row.plan_updated_at.toISOString(),
      billingCustomerId: row.billing_customer_id,
      billingSubscriptionId: row.billing_subscription_id,
      providerName: this.providerName,
      devSimulatorEnabled: isDevBillingSimulatorEnabled(),
    };
  }

  async createCheckoutSession(
    userId: string,
    targetTier: PlanTier,
  ): Promise<{ checkoutUrl: string | null; mode: "dev_simulator" | "external" }> {
    if (!isDevBillingSimulatorEnabled()) {
      throw new BillingNotConfiguredError(
        "Billing provider is not configured in this environment.",
      );
    }
    await this.switchPlanDev(userId, targetTier);
    return {
      checkoutUrl: null,
      mode: "dev_simulator",
    };
  }

  async switchPlanDev(
    userId: string,
    targetTier: PlanTier,
  ): Promise<BillingSubscriptionStatus> {
    if (!isDevBillingSimulatorEnabled()) {
      throw new BillingNotConfiguredError(
        "Billing provider is not configured in this environment.",
      );
    }
    const res = await query<UserBillingRow>(
      `UPDATE users
       SET plan_tier = $2,
           plan_updated_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING plan_tier, plan_override_tier, plan_override_expires_at, plan_updated_at, billing_customer_id, billing_subscription_id`,
      [userId, targetTier],
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error("Account not found while updating plan tier.");
    }

    return {
      planTier: resolveEffectivePlanTier(
        row.plan_tier,
        row.plan_override_tier,
        row.plan_override_expires_at,
      ),
      planUpdatedAt: row.plan_updated_at.toISOString(),
      billingCustomerId: row.billing_customer_id,
      billingSubscriptionId: row.billing_subscription_id,
      providerName: this.providerName,
      devSimulatorEnabled: isDevBillingSimulatorEnabled(),
    };
  }
}

const localDevProvider = new LocalDevBillingProvider();
const stripeProvider = new StripeBillingProvider();

export function getBillingProvider(): BillingProvider {
  if (!isDevBillingSimulatorEnabled() && isStripeConfigured()) {
    return stripeProvider;
  }
  return localDevProvider;
}
