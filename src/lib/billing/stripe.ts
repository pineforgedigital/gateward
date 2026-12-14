import type { BillingProvider, BillingSubscriptionStatus } from "@/lib/billing/provider";
import { query } from "@/lib/db";
import {
  MAX_EXTRA_TEAM_SEATS,
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";
import {
  LEGAL_TERMS_VERSION,
  STRIPE_CHECKOUT_LEGAL_NOTICE,
} from "@/lib/legal/config";

const STRIPE_API_TIMEOUT_MS = 10_000;

interface UserStripeRow {
  email: string;
  plan_tier: string;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
  extra_team_seats: number;
  plan_updated_at: Date;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
}

function getStripeApiBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.STRIPE_API_BASE_URL?.trim();
  return configured ? configured.replace(/\/+$/, "") : "https://api.stripe.com";
}

function getAppOrigin(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw = env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";
  try {
    return new URL(raw).origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function getStripeWebhookSecret(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const secret = env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret || secret.startsWith("replace-with-")) {
    return null;
  }
  return secret;
}

export function isStripeConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  const proPrice = env.STRIPE_PRICE_PRO?.trim();
  const teamPrice = env.STRIPE_PRICE_TEAM?.trim();
  return Boolean(secretKey && proPrice && teamPrice);
}

export function getStripePriceIdForTier(
  tier: PlanTier,
  env: Record<string, string | undefined> = process.env,
  interval: "monthly" | "annual" = "monthly",
): string | null {
  if (tier === "pro") {
    return interval === "annual"
      ? env.STRIPE_PRICE_PRO_ANNUAL?.trim() || null
      : env.STRIPE_PRICE_PRO?.trim() || null;
  }
  if (tier === "team") {
    return interval === "annual"
      ? env.STRIPE_PRICE_TEAM_ANNUAL?.trim() || null
      : env.STRIPE_PRICE_TEAM?.trim() || null;
  }
  return null;
}

export function getStripeExtraSeatPriceId(
  env: Record<string, string | undefined> = process.env,
  interval: "monthly" | "annual" = "monthly",
): string | null {
  return interval === "annual"
    ? env.STRIPE_PRICE_TEAM_EXTRA_SEAT_ANNUAL?.trim() ||
        env.STRIPE_PRICE_TEAM_EXTRA_SEAT?.trim() ||
        null
    : env.STRIPE_PRICE_TEAM_EXTRA_SEAT?.trim() || null;
}

export function isStripeExtraSeatPriceId(
  priceId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!priceId) return false;
  const trimmed = priceId.trim();
  if (!trimmed) return false;
  return (
    trimmed === env.STRIPE_PRICE_TEAM_EXTRA_SEAT?.trim() ||
    trimmed === env.STRIPE_PRICE_TEAM_EXTRA_SEAT_ANNUAL?.trim()
  );
}

export function mapStripePriceIdToPlanTier(
  priceId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): PlanTier | null {
  if (!priceId) return null;
  const trimmed = priceId.trim();
  if (
    trimmed &&
    (trimmed === env.STRIPE_PRICE_PRO?.trim() ||
      trimmed === env.STRIPE_PRICE_PRO_ANNUAL?.trim())
  ) {
    return "pro";
  }
  if (
    trimmed &&
    (trimmed === env.STRIPE_PRICE_TEAM?.trim() ||
      trimmed === env.STRIPE_PRICE_TEAM_ANNUAL?.trim())
  ) {
    return "team";
  }
  return null;
}

export function buildStripeCheckoutFormParams(params: {
  priceId: string;
  userId: string;
  targetTier: PlanTier;
  origin: string;
  billingCustomerId: string | null;
  customerEmail: string;
  extraSeats?: number;
  extraSeatPriceId?: string | null;
}): URLSearchParams {
  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("line_items[0][price]", params.priceId);
  form.set("line_items[0][quantity]", "1");
  const normalizedExtraSeats =
    params.targetTier === "team" &&
    typeof params.extraSeats === "number" &&
    Number.isFinite(params.extraSeats)
      ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(params.extraSeats)))
      : 0;
  if (normalizedExtraSeats > 0 && params.extraSeatPriceId) {
    form.set("line_items[1][price]", params.extraSeatPriceId);
    form.set("line_items[1][quantity]", String(normalizedExtraSeats));
  }
  form.set("client_reference_id", params.userId);
  form.set("metadata[gateward_user_id]", params.userId);
  form.set("metadata[target_tier]", params.targetTier);
  form.set("metadata[extra_seats]", String(normalizedExtraSeats));
  form.set("metadata[terms_version]", LEGAL_TERMS_VERSION);
  form.set("subscription_data[metadata][gateward_user_id]", params.userId);
  form.set("subscription_data[metadata][target_tier]", params.targetTier);
  form.set("subscription_data[metadata][extra_seats]", String(normalizedExtraSeats));
  form.set("custom_text[submit][message]", STRIPE_CHECKOUT_LEGAL_NOTICE);
  form.set("success_url", `${params.origin}/app/billing?checkout=success`);
  form.set("cancel_url", `${params.origin}/app/billing?checkout=cancel`);
  if (params.billingCustomerId) {
    form.set("customer", params.billingCustomerId);
  } else {
    form.set("customer_email", params.customerEmail);
  }
  return form;
}

export class StripeBillingProvider implements BillingProvider {
  readonly providerName = "stripe";
  readonly isDevSimulator = false;

  private getSecretKey(): string {
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    if (!key) {
      throw new Error("STRIPE_SECRET_KEY is not configured.");
    }
    return key;
  }

  private async postStripeForm<T extends Record<string, unknown>>(
    path: string,
    params: URLSearchParams,
  ): Promise<T> {
    const baseUrl = getStripeApiBaseUrl();
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.getSecretKey()}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    });

    const data = (await res.json().catch(() => null)) as
      | (T & { error?: { message?: string } })
      | null;

    if (!res.ok || !data) {
      throw new Error(
        data?.error?.message ?? `Stripe API request failed (HTTP ${res.status}).`,
      );
    }

    return data;
  }

  async getSubscriptionStatus(
    userId: string,
  ): Promise<BillingSubscriptionStatus> {
    const res = await query<UserStripeRow>(
      `SELECT email, plan_tier, plan_override_tier, plan_override_expires_at, extra_team_seats, plan_updated_at, billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error("Account not found for Stripe billing status lookup.");
    }

    const planTier = resolveEffectivePlanTier(
      row.plan_tier,
      row.plan_override_tier,
      row.plan_override_expires_at,
    );

    return {
      planTier,
      extraTeamSeats:
        planTier === "team"
          ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, row.extra_team_seats ?? 0))
          : 0,
      planUpdatedAt: row.plan_updated_at.toISOString(),
      billingCustomerId: row.billing_customer_id,
      billingSubscriptionId: row.billing_subscription_id,
      providerName: this.providerName,
      devSimulatorEnabled: false,
    };
  }

  async createCheckoutSession(
    userId: string,
    targetTier: PlanTier,
    interval: "monthly" | "annual" = "monthly",
    extraSeats: number = 0,
  ): Promise<{ checkoutUrl: string | null; mode: "dev_simulator" | "external" }> {
    const priceId = getStripePriceIdForTier(targetTier, process.env, interval);
    if (!priceId) {
      throw new Error(
        `Stripe price ID is not configured for tier '${targetTier}' (${interval}).`,
      );
    }

    const normalizedExtraSeats =
      targetTier === "team" && Number.isFinite(extraSeats)
        ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(extraSeats)))
        : 0;
    const extraSeatPriceId =
      normalizedExtraSeats > 0
        ? getStripeExtraSeatPriceId(process.env, interval)
        : null;
    if (normalizedExtraSeats > 0 && !extraSeatPriceId) {
      throw new Error(
        "Stripe extra Team seat price ID (STRIPE_PRICE_TEAM_EXTRA_SEAT) is not configured.",
      );
    }

    const userRes = await query<{
      email: string;
      billing_customer_id: string | null;
    }>(
      `SELECT email, billing_customer_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new Error("Account not found.");
    }

    const origin = getAppOrigin();
    const form = buildStripeCheckoutFormParams({
      priceId,
      userId,
      targetTier,
      origin,
      billingCustomerId: user.billing_customer_id,
      customerEmail: user.email,
      extraSeats: normalizedExtraSeats,
      extraSeatPriceId,
    });

    const session = await this.postStripeForm<{ url?: string }>(
      "/v1/checkout/sessions",
      form,
    );
    if (!session.url) {
      throw new Error("Stripe Checkout response did not include a redirect URL.");
    }

    return {
      checkoutUrl: session.url,
      mode: "external",
    };
  }

  async createEmbeddedSubscriptionIntent(
    userId: string,
    targetTier: "pro" | "team",
    interval: "monthly" | "annual" = "monthly",
    extraSeats: number = 0,
  ): Promise<{
    subscriptionId: string;
    clientSecret: string;
    amountDueCents: number | null;
    currency: string;
  }> {
    const priceId = getStripePriceIdForTier(targetTier, process.env, interval);
    if (!priceId) {
      throw new Error(
        `Stripe price ID is not configured for tier '${targetTier}' (${interval}).`,
      );
    }

    const normalizedExtraSeats =
      targetTier === "team" && Number.isFinite(extraSeats)
        ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(extraSeats)))
        : 0;
    const extraSeatPriceId =
      normalizedExtraSeats > 0
        ? getStripeExtraSeatPriceId(process.env, interval)
        : null;
    if (normalizedExtraSeats > 0 && !extraSeatPriceId) {
      throw new Error(
        "Stripe extra Team seat price ID (STRIPE_PRICE_TEAM_EXTRA_SEAT) is not configured.",
      );
    }

    const userRes = await query<{
      email: string;
      billing_customer_id: string | null;
    }>(
      `SELECT email, billing_customer_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new Error("Account not found.");
    }

    let customerId = user.billing_customer_id;
    if (!customerId) {
      const custForm = new URLSearchParams();
      custForm.set("email", user.email);
      custForm.set("metadata[gateward_user_id]", userId);
      const createdCustomer = await this.postStripeForm<{ id?: string }>(
        "/v1/customers",
        custForm,
      );
      if (!createdCustomer.id) {
        throw new Error("Stripe Customer response did not include an id.");
      }
      customerId = createdCustomer.id;
      await query(
        `UPDATE users
         SET billing_customer_id = COALESCE(billing_customer_id, $2),
             updated_at = NOW()
         WHERE id = $1`,
        [userId, customerId],
      );
    }

    const subForm = new URLSearchParams();
    subForm.set("customer", customerId);
    subForm.set("items[0][price]", priceId);
    subForm.set("items[0][quantity]", "1");
    if (normalizedExtraSeats > 0 && extraSeatPriceId) {
      subForm.set("items[1][price]", extraSeatPriceId);
      subForm.set("items[1][quantity]", String(normalizedExtraSeats));
    }
    subForm.set("payment_behavior", "default_incomplete");
    subForm.set(
      "payment_settings[save_default_payment_method]",
      "on_subscription",
    );
    subForm.set("expand[0]", "latest_invoice.payment_intent");
    subForm.set("expand[1]", "latest_invoice.confirmation_secret");
    subForm.set("metadata[gateward_user_id]", userId);
    subForm.set("metadata[target_tier]", targetTier);
    subForm.set("metadata[extra_seats]", String(normalizedExtraSeats));
    subForm.set("metadata[terms_version]", LEGAL_TERMS_VERSION);

    const subscription = await this.postStripeForm<{
      id?: string;
      latest_invoice?: {
        amount_due?: number;
        currency?: string;
        confirmation_secret?: { client_secret?: string | null } | null;
        payment_intent?: { client_secret?: string | null } | null;
      } | null;
    }>("/v1/subscriptions", subForm);

    const clientSecret =
      subscription.latest_invoice?.confirmation_secret?.client_secret ??
      subscription.latest_invoice?.payment_intent?.client_secret ??
      null;

    if (!subscription.id || !clientSecret) {
      throw new Error(
        "Stripe subscription response did not include a payment client secret.",
      );
    }

    const amountDue = subscription.latest_invoice?.amount_due;
    return {
      subscriptionId: subscription.id,
      clientSecret,
      amountDueCents:
        typeof amountDue === "number" && Number.isFinite(amountDue)
          ? amountDue
          : null,
      currency:
        typeof subscription.latest_invoice?.currency === "string"
          ? subscription.latest_invoice.currency
          : "usd",
    };
  }

  async createPortalSession(
    userId: string,
    returnUrl?: string,
  ): Promise<{ portalUrl: string }> {
    const userRes = await query<{ billing_customer_id: string | null }>(
      `SELECT billing_customer_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const customerId = userRes.rows[0]?.billing_customer_id;
    if (!customerId) {
      throw new Error("No active Stripe customer profile is attached to this account.");
    }

    const form = new URLSearchParams();
    form.set("customer", customerId);
    form.set("return_url", returnUrl || `${getAppOrigin()}/app/billing`);

    const portal = await this.postStripeForm<{ url?: string }>(
      "/v1/billing_portal/sessions",
      form,
    );
    if (!portal.url) {
      throw new Error("Stripe Billing Portal response did not include a redirect URL.");
    }

    return { portalUrl: portal.url };
  }
}

/**
 * Syncs an updated verified account email onto an attached Stripe customer.
 * No-ops gracefully when Stripe billing is not configured.
 */
export async function updateStripeCustomerEmail(
  customerId: string,
  newEmail: string,
): Promise<void> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey || !isStripeConfigured()) {
    return;
  }

  const baseUrl = getStripeApiBaseUrl();
  const form = new URLSearchParams();
  form.set("email", newEmail);

  const res = await fetch(
    `${baseUrl}/v1/customers/${encodeURIComponent(customerId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    },
  );
  if (!res.ok) {
    throw new Error(`Stripe customer email update failed (HTTP ${res.status}).`);
  }
}

/**
 * Cancels an active Stripe subscription before deleting an account.
 * No-ops gracefully when Stripe billing is not configured.
 */
export async function cancelStripeSubscription(
  subscriptionId: string,
): Promise<void> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey || !isStripeConfigured()) {
    return;
  }

  const baseUrl = getStripeApiBaseUrl();
  const res = await fetch(
    `${baseUrl}/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    },
  );
  // Treat already-canceled / 404 subscription as already inactive.
  if (!res.ok && res.status !== 404) {
    throw new Error(`Stripe subscription cancellation failed (HTTP ${res.status}).`);
  }
}
