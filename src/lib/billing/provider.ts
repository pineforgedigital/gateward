import { isStripeConfigured, StripeBillingProvider } from "@/lib/billing/stripe";
import { query } from "@/lib/db";
import {
  MAX_EXTRA_TEAM_SEATS,
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";

export interface BillingSubscriptionStatus {
  readonly planTier: PlanTier;
  readonly extraTeamSeats: number;
  readonly planUpdatedAt: string;
  readonly planOverrideExpiresAt?: string | null;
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
    extraSeats?: number,
  ): Promise<{ checkoutUrl: string | null; mode: "dev_simulator" | "external" }>;
  createPortalSession?(
    userId: string,
    returnUrl?: string,
  ): Promise<{ portalUrl: string }>;
  switchPlanDev?(
    userId: string,
    targetTier: PlanTier,
    extraSeats?: number,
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

/**
 * Returns true when Free Open Beta mode is active: either explicitly opted in
 * via `BILLING_OPEN_BETA_MODE=true`, or in production when Stripe is unconfigured
 * and the dev billing simulator is disabled.
 */
export function isFreeOpenBetaEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.BILLING_OPEN_BETA_MODE?.trim().toLowerCase() === "true") {
    return true;
  }
  return !isDevBillingSimulatorEnabled(env) && !isStripeConfigured(env);
}

interface UserBillingRow {
  plan_tier: string;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
  extra_team_seats: number;
  plan_updated_at: Date;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
}

function clampExtraSeats(extraSeats: number): number {
  if (!Number.isFinite(extraSeats)) return 0;
  return Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(extraSeats)));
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
      `SELECT plan_tier, plan_override_tier, plan_override_expires_at, extra_team_seats, plan_updated_at, billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error("Account not found for billing status lookup.");
    }

    const planTier = resolveEffectivePlanTier(
      row.plan_tier,
      row.plan_override_tier,
      row.plan_override_expires_at,
    );
    const activeOverrideExpiresAt =
      row.plan_override_tier &&
      row.plan_override_expires_at &&
      row.plan_override_expires_at.getTime() > Date.now()
        ? row.plan_override_expires_at.toISOString()
        : null;

    return {
      planTier,
      extraTeamSeats: planTier === "team" ? clampExtraSeats(row.extra_team_seats ?? 0) : 0,
      planUpdatedAt: row.plan_updated_at.toISOString(),
      planOverrideExpiresAt: activeOverrideExpiresAt,
      billingCustomerId: row.billing_customer_id,
      billingSubscriptionId: row.billing_subscription_id,
      providerName: this.providerName,
      devSimulatorEnabled: isDevBillingSimulatorEnabled(),
    };
  }

  async createCheckoutSession(
    userId: string,
    targetTier: PlanTier,
    interval: "monthly" | "annual" = "monthly",
    extraSeats: number = 0,
  ): Promise<{ checkoutUrl: string | null; mode: "dev_simulator" | "external" }> {
    void interval;
    if (!isDevBillingSimulatorEnabled()) {
      throw new BillingNotConfiguredError(
        "Billing provider is not configured in this environment.",
      );
    }
    await this.switchPlanDev(userId, targetTier, extraSeats);
    return {
      checkoutUrl: null,
      mode: "dev_simulator",
    };
  }

  async switchPlanDev(
    userId: string,
    targetTier: PlanTier,
    extraSeats: number = 0,
  ): Promise<BillingSubscriptionStatus> {
    if (!isDevBillingSimulatorEnabled()) {
      throw new BillingNotConfiguredError(
        "Billing provider is not configured in this environment.",
      );
    }
    const normalizedExtra = targetTier === "team" ? clampExtraSeats(extraSeats) : 0;
    const res = await query<UserBillingRow>(
      `UPDATE users
       SET plan_tier = $2,
           extra_team_seats = $3,
           plan_updated_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING plan_tier, plan_override_tier, plan_override_expires_at, extra_team_seats, plan_updated_at, billing_customer_id, billing_subscription_id`,
      [userId, targetTier, normalizedExtra],
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error("Account not found while updating plan tier.");
    }

    const planTier = resolveEffectivePlanTier(
      row.plan_tier,
      row.plan_override_tier,
      row.plan_override_expires_at,
    );
    const activeOverrideExpiresAt =
      row.plan_override_tier &&
      row.plan_override_expires_at &&
      row.plan_override_expires_at.getTime() > Date.now()
        ? row.plan_override_expires_at.toISOString()
        : null;

    return {
      planTier,
      extraTeamSeats: planTier === "team" ? clampExtraSeats(row.extra_team_seats ?? 0) : 0,
      planUpdatedAt: row.plan_updated_at.toISOString(),
      planOverrideExpiresAt: activeOverrideExpiresAt,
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
  if (
    !isDevBillingSimulatorEnabled() &&
    !isFreeOpenBetaEnabled() &&
    isStripeConfigured()
  ) {
    return stripeProvider;
  }
  return localDevProvider;
}
