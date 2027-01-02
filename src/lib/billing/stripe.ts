import type { BillingProvider, BillingSubscriptionStatus } from "@/lib/billing/provider";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  getEffectiveOrgSeatAllowance,
  MAX_EXTRA_TEAM_SEATS,
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";
import {
  LEGAL_TERMS_VERSION,
  STRIPE_CHECKOUT_LEGAL_NOTICE,
} from "@/lib/legal/config";

const STRIPE_API_TIMEOUT_MS = 10_000;

export class BillingActionError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BillingActionError";
    this.status = status;
  }
}

export interface StripeBillingCapabilities {
  readonly proAnnualAvailable: boolean;
  readonly teamAnnualAvailable: boolean;
  readonly teamExtraSeatAvailable: boolean;
}

export interface LiveSubscriptionPaymentMethod {
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number | null;
  readonly expYear: number | null;
}

export interface LiveSubscriptionDetails {
  readonly subscriptionId: string;
  readonly status: string;
  readonly tier: "pro" | "team" | null;
  readonly interval: "monthly" | "annual";
  readonly extraSeats: number;
  readonly currentPeriodEnd: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly cancelAt: string | null;
  readonly totalAmountCents: number | null;
  readonly currency: string;
  readonly paymentMethod: LiveSubscriptionPaymentMethod | null;
}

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
    ? env.STRIPE_PRICE_TEAM_EXTRA_SEAT_ANNUAL?.trim() || null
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

export function getStripeBillingCapabilities(
  env: Record<string, string | undefined> = process.env,
): StripeBillingCapabilities {
  return {
    proAnnualAvailable: Boolean(env.STRIPE_PRICE_PRO_ANNUAL?.trim()),
    teamAnnualAvailable: Boolean(env.STRIPE_PRICE_TEAM_ANNUAL?.trim()),
    teamExtraSeatAvailable: Boolean(
      env.STRIPE_PRICE_TEAM_EXTRA_SEAT?.trim() ||
        env.STRIPE_PRICE_TEAM_EXTRA_SEAT_ANNUAL?.trim(),
    ),
  };
}

function asNonEmptyString(val: unknown): string | null {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function toIsoFromUnixSeconds(val: unknown): string | null {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return new Date(val * 1000).toISOString();
  }
  return null;
}

interface RawStripeSubscriptionItem {
  id: string;
  priceId: string | null;
  quantity: number;
  unitAmount: number | null;
  currency: string | null;
  recurringInterval: string | null;
  currentPeriodEnd: string | null;
}

function extractSubscriptionItems(
  sub: Record<string, unknown>,
): RawStripeSubscriptionItem[] {
  const itemsObj = sub.items as { data?: unknown[] } | undefined;
  if (!Array.isArray(itemsObj?.data)) {
    return [];
  }
  const results: RawStripeSubscriptionItem[] = [];
  for (const raw of itemsObj.data) {
    const item = raw as {
      id?: unknown;
      quantity?: unknown;
      current_period_end?: unknown;
      price?: {
        id?: unknown;
        unit_amount?: unknown;
        currency?: unknown;
        recurring?: { interval?: unknown } | null;
      } | null;
    };
    const id = asNonEmptyString(item?.id) ?? "";
    const priceId = asNonEmptyString(item?.price?.id);
    const quantity =
      typeof item?.quantity === "number" && Number.isFinite(item.quantity)
        ? Math.max(0, Math.floor(item.quantity))
        : 1;
    const unitAmount =
      typeof item?.price?.unit_amount === "number" &&
      Number.isFinite(item.price.unit_amount)
        ? item.price.unit_amount
        : null;
    const currency = asNonEmptyString(item?.price?.currency);
    const recurringInterval = asNonEmptyString(
      item?.price?.recurring?.interval,
    );
    const currentPeriodEnd = toIsoFromUnixSeconds(item?.current_period_end);
    results.push({
      id,
      priceId,
      quantity,
      unitAmount,
      currency,
      recurringInterval,
      currentPeriodEnd,
    });
  }
  return results;
}

export function parseStripeSubscriptionDetails(
  sub: Record<string, unknown>,
  env: Record<string, string | undefined> = process.env,
): LiveSubscriptionDetails {
  const subscriptionId = asNonEmptyString(sub.id) ?? "";
  const status = asNonEmptyString(sub.status) ?? "active";
  const items = extractSubscriptionItems(sub);

  let baseItem: RawStripeSubscriptionItem | null = null;
  let mappedTier: "pro" | "team" | null = null;
  let extraSeatsTotal = 0;
  let totalAmountCents = 0;
  let hasAnyAmount = false;

  for (const item of items) {
    if (item.unitAmount !== null) {
      totalAmountCents += item.unitAmount * item.quantity;
      hasAnyAmount = true;
    }
    if (isStripeExtraSeatPriceId(item.priceId, env)) {
      extraSeatsTotal += item.quantity;
      continue;
    }
    const candidateTier = mapStripePriceIdToPlanTier(item.priceId, env);
    if (!baseItem && (candidateTier === "pro" || candidateTier === "team")) {
      baseItem = item;
      mappedTier = candidateTier;
    }
  }

  if (!baseItem) {
    baseItem = items.find((i) => !isStripeExtraSeatPriceId(i.priceId, env)) ?? null;
  }

  const meta =
    typeof sub.metadata === "object" && sub.metadata !== null
      ? (sub.metadata as Record<string, unknown>)
      : {};
  const metaTier = asNonEmptyString(meta.target_tier);
  const tier: "pro" | "team" | null =
    mappedTier ?? (metaTier === "pro" || metaTier === "team" ? metaTier : null);

  const extraSeats =
    tier === "team"
      ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, extraSeatsTotal))
      : 0;

  const interval: "monthly" | "annual" =
    baseItem?.recurringInterval === "year" ? "annual" : "monthly";

  const currentPeriodEnd =
    toIsoFromUnixSeconds(sub.current_period_end) ??
    baseItem?.currentPeriodEnd ??
    items[0]?.currentPeriodEnd ??
    null;

  const cancelAtPeriodEnd = Boolean(sub.cancel_at_period_end);
  const cancelAt = toIsoFromUnixSeconds(sub.cancel_at);

  const currency =
    baseItem?.currency ??
    items[0]?.currency ??
    asNonEmptyString(sub.currency) ??
    "usd";

  let paymentMethod: LiveSubscriptionPaymentMethod | null = null;
  const rawPm = sub.default_payment_method;
  if (typeof rawPm === "object" && rawPm !== null) {
    const pmObj = rawPm as {
      card?: {
        brand?: unknown;
        last4?: unknown;
        exp_month?: unknown;
        exp_year?: unknown;
      } | null;
    };
    const brand = asNonEmptyString(pmObj.card?.brand);
    const last4 = asNonEmptyString(pmObj.card?.last4);
    if (brand && last4) {
      paymentMethod = {
        brand,
        last4,
        expMonth:
          typeof pmObj.card?.exp_month === "number" &&
          Number.isFinite(pmObj.card.exp_month)
            ? pmObj.card.exp_month
            : null,
        expYear:
          typeof pmObj.card?.exp_year === "number" &&
          Number.isFinite(pmObj.card.exp_year)
            ? pmObj.card.exp_year
            : null,
      };
    }
  }

  return {
    subscriptionId,
    status,
    tier,
    interval,
    extraSeats,
    currentPeriodEnd,
    cancelAtPeriodEnd,
    cancelAt,
    totalAmountCents: hasAnyAmount ? totalAmountCents : null,
    currency,
    paymentMethod,
  };
}

export function buildSubscriptionChangeFormParams(params: {
  currentItems: ReadonlyArray<{
    id: string;
    priceId: string | null;
    quantity: number;
  }>;
  targetTier: "pro" | "team";
  targetBasePriceId: string;
  targetExtraSeats: number;
  extraSeatPriceId: string | null;
  userId: string;
  resumeIfCanceling?: boolean;
  env?: Record<string, string | undefined>;
}): URLSearchParams {
  const env = params.env ?? process.env;
  const baseItem =
    params.currentItems.find((item) => {
      const tier = mapStripePriceIdToPlanTier(item.priceId, env);
      return tier === "pro" || tier === "team";
    }) ??
    params.currentItems.find(
      (item) => !isStripeExtraSeatPriceId(item.priceId, env),
    );

  if (!baseItem || !baseItem.id) {
    throw new BillingActionError(
      400,
      "Could not locate the base plan item on your active subscription.",
    );
  }

  const extraSeatItem = params.currentItems.find((item) =>
    isStripeExtraSeatPriceId(item.priceId, env),
  );

  const normalizedExtraSeats =
    params.targetTier === "team" && Number.isFinite(params.targetExtraSeats)
      ? Math.max(
          0,
          Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(params.targetExtraSeats)),
        )
      : 0;

  if (
    params.targetTier === "team" &&
    normalizedExtraSeats > 0 &&
    !params.extraSeatPriceId
  ) {
    throw new BillingActionError(
      400,
      "Extra Team seats price ID (STRIPE_PRICE_TEAM_EXTRA_SEAT) is not configured.",
    );
  }

  const form = new URLSearchParams();
  form.set("items[0][id]", baseItem.id);
  form.set("items[0][price]", params.targetBasePriceId);
  form.set("items[0][quantity]", "1");

  if (
    params.targetTier === "team" &&
    normalizedExtraSeats > 0 &&
    params.extraSeatPriceId
  ) {
    if (extraSeatItem?.id) {
      form.set("items[1][id]", extraSeatItem.id);
    }
    form.set("items[1][price]", params.extraSeatPriceId);
    form.set("items[1][quantity]", String(normalizedExtraSeats));
  } else if (extraSeatItem?.id) {
    form.set("items[1][id]", extraSeatItem.id);
    form.set("items[1][deleted]", "true");
  }

  form.set("proration_behavior", "create_prorations");
  form.set("metadata[gateward_user_id]", params.userId);
  form.set("metadata[target_tier]", params.targetTier);
  form.set("metadata[extra_seats]", String(normalizedExtraSeats));
  if (params.resumeIfCanceling) {
    form.set("cancel_at_period_end", "false");
  }
  form.set("expand[0]", "default_payment_method");
  form.set("expand[1]", "items.data.price");
  return form;
}

export async function getMaxOwnedOrgOccupiedSeats(
  userId: string,
): Promise<number> {
  const res = await query<{ max_occupied: number }>(
    `SELECT COALESCE(MAX(seat_counts.occupied), 0)::int AS max_occupied
     FROM (
       SELECT (
         (
           SELECT COUNT(*)::int
           FROM organization_members om
           WHERE om.organization_id = o.id
             AND om.status IN ('active', 'pending')
         ) + (
           SELECT COUNT(*)::int
           FROM organization_email_invites ei
           WHERE ei.organization_id = o.id
             AND ei.status = 'pending'
             AND ei.expires_at > NOW()
         )
       ) AS occupied
       FROM organizations o
       WHERE o.owner_id = $1
     ) seat_counts`,
    [userId],
  );
  return res.rows[0]?.max_occupied ?? 0;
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

class StripeHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "StripeHttpError";
    this.status = status;
  }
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

  private async getStripeJson<T extends Record<string, unknown>>(
    path: string,
  ): Promise<T> {
    const baseUrl = getStripeApiBaseUrl();
    const res = await fetch(`${baseUrl}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.getSecretKey()}`,
      },
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    });

    const data = (await res.json().catch(() => null)) as
      | (T & { error?: { message?: string } })
      | null;

    if (!res.ok || !data) {
      throw new StripeHttpError(
        res.status,
        data?.error?.message ?? `Stripe API request failed (HTTP ${res.status}).`,
      );
    }

    return data;
  }

  private async postStripeForm<T extends Record<string, unknown>>(
    path: string,
    params: URLSearchParams,
    options?: { idempotencyKey?: string },
  ): Promise<T> {
    const baseUrl = getStripeApiBaseUrl();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.getSecretKey()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    };
    if (options?.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers,
      body: params.toString(),
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    });

    const data = (await res.json().catch(() => null)) as
      | (T & { error?: { message?: string } })
      | null;

    if (!res.ok || !data) {
      throw new StripeHttpError(
        res.status,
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
    const activeOverrideExpiresAt =
      row.plan_override_tier &&
      row.plan_override_expires_at &&
      row.plan_override_expires_at.getTime() > Date.now()
        ? row.plan_override_expires_at.toISOString()
        : null;

    return {
      planTier,
      extraTeamSeats:
        planTier === "team"
          ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, row.extra_team_seats ?? 0))
          : 0,
      planUpdatedAt: row.plan_updated_at.toISOString(),
      planOverrideExpiresAt: activeOverrideExpiresAt,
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
      billing_subscription_id: string | null;
    }>(
      `SELECT email, billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new Error("Account not found.");
    }

    if (user.billing_subscription_id) {
      let existingSub: Record<string, unknown> | null = null;
      try {
        existingSub = await this.getStripeJson<Record<string, unknown>>(
          `/v1/subscriptions/${encodeURIComponent(user.billing_subscription_id)}`,
        );
      } catch (err) {
        if (err instanceof StripeHttpError && err.status === 404) {
          existingSub = null;
        } else {
          throw err;
        }
      }
      const existingStatus = asNonEmptyString(existingSub?.status);
      if (
        existingStatus === "active" ||
        existingStatus === "trialing" ||
        existingStatus === "past_due"
      ) {
        throw new BillingActionError(
          409,
          "You already have an active subscription. Use the subscription management controls on this page to switch plans or adjust seats.",
        );
      }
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
      billing_subscription_id: string | null;
    }>(
      `SELECT email, billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new Error("Account not found.");
    }

    if (user.billing_subscription_id) {
      let existingSub: Record<string, unknown> | null = null;
      try {
        existingSub = await this.getStripeJson<Record<string, unknown>>(
          `/v1/subscriptions/${encodeURIComponent(user.billing_subscription_id)}`,
        );
      } catch (err) {
        if (err instanceof StripeHttpError && err.status === 404) {
          existingSub = null;
        } else {
          throw err;
        }
      }
      const existingStatus = asNonEmptyString(existingSub?.status);
      if (
        existingStatus === "active" ||
        existingStatus === "trialing" ||
        existingStatus === "past_due"
      ) {
        throw new BillingActionError(
          409,
          "You already have an active subscription. Use the subscription management controls on this page to switch plans or adjust seats.",
        );
      }
    }

    let customerId = user.billing_customer_id;
    if (!customerId) {
      const custForm = new URLSearchParams();
      custForm.set("email", user.email);
      custForm.set("metadata[gateward_user_id]", userId);
      const createdCustomer = await this.postStripeForm<{ id?: string }>(
        "/v1/customers",
        custForm,
        { idempotencyKey: `gateward-cust-${userId}` },
      );
      if (!createdCustomer.id) {
        throw new Error("Stripe Customer response did not include an id.");
      }
      const updatedCust = await query<{ billing_customer_id: string }>(
        `UPDATE users
         SET billing_customer_id = COALESCE(billing_customer_id, $2),
             updated_at = NOW()
         WHERE id = $1
         RETURNING billing_customer_id`,
        [userId, createdCustomer.id],
      );
      customerId = updatedCust.rows[0]?.billing_customer_id ?? createdCustomer.id;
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
      throw new BillingActionError(
        400,
        "No active Stripe customer profile is attached to this account.",
      );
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

  async getLiveSubscriptionDetails(
    userId: string,
  ): Promise<LiveSubscriptionDetails | null> {
    const userRes = await query<{
      billing_customer_id: string | null;
      billing_subscription_id: string | null;
    }>(
      `SELECT billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      return null;
    }

    try {
      let subObj: Record<string, unknown> | null = null;
      if (user.billing_subscription_id) {
        const fetched = await this.getStripeJson<Record<string, unknown>>(
          `/v1/subscriptions/${encodeURIComponent(user.billing_subscription_id)}?expand[]=default_payment_method&expand[]=items.data.price`,
        );
        const status = asNonEmptyString(fetched.status);
        if (
          status === "active" ||
          status === "trialing" ||
          status === "past_due" ||
          status === "paused"
        ) {
          subObj = fetched;
        }
      }

      if (!subObj && user.billing_customer_id) {
        const list = await this.getStripeJson<{ data?: unknown[] }>(
          `/v1/subscriptions?customer=${encodeURIComponent(user.billing_customer_id)}&status=active&limit=1&expand[]=data.default_payment_method&expand[]=data.items.data.price`,
        );
        const first = list.data?.[0];
        if (typeof first === "object" && first !== null) {
          subObj = first as Record<string, unknown>;
        }
      }

      if (!subObj) {
        return null;
      }

      return parseStripeSubscriptionDetails(subObj);
    } catch {
      return null;
    }
  }

  private async persistSyncedSubscription(
    userId: string,
    subObj: Record<string, unknown>,
    auditAction:
      | "checkout_synced"
      | "plan_changed"
      | "seats_updated"
      | "cancel_scheduled"
      | "resumed",
    ipHash?: string | null,
  ): Promise<{
    status: BillingSubscriptionStatus;
    liveSubscription: LiveSubscriptionDetails;
  }> {
    const liveSubscription = parseStripeSubscriptionDetails(subObj);
    if (liveSubscription.tier === null) {
      throw new BillingActionError(
        500,
        "Unable to map Stripe subscription price to a configured Gateward plan.",
      );
    }
    const nextTier: PlanTier = liveSubscription.tier;
    const nextExtraSeats =
      nextTier === "team" ? liveSubscription.extraSeats : 0;
    const customerId =
      typeof subObj.customer === "string"
        ? asNonEmptyString(subObj.customer)
        : typeof subObj.customer === "object" && subObj.customer !== null
          ? asNonEmptyString((subObj.customer as { id?: unknown }).id)
          : null;

    const updated = await withTransaction(async (client) => {
      const currentRes = await client.query<{ plan_tier: string }>(
        `SELECT plan_tier
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [userId],
      );
      const previousTier = currentRes.rows[0]?.plan_tier ?? "free";

      const updateRes = await client.query<UserStripeRow>(
        `UPDATE users
         SET plan_tier = $2,
             extra_team_seats = $5,
             billing_customer_id = COALESCE($3, billing_customer_id),
             billing_subscription_id = COALESCE($4, billing_subscription_id),
             plan_updated_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
         RETURNING email, plan_tier, plan_override_tier, plan_override_expires_at, extra_team_seats, plan_updated_at, billing_customer_id, billing_subscription_id`,
        [
          userId,
          nextTier,
          customerId,
          liveSubscription.subscriptionId || null,
          nextExtraSeats,
        ],
      );
      const row = updateRes.rows[0];
      if (!row) {
        throw new Error("Account not found while updating billing subscription.");
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: userId,
        actorUserId: userId,
        eventType: "billing.plan_changed",
        targetId: liveSubscription.subscriptionId || null,
        metadata: {
          provider: "stripe",
          action: auditAction,
          previous_tier: previousTier,
          next_tier: nextTier,
          extra_seats: nextExtraSeats,
          cancel_at_period_end: liveSubscription.cancelAtPeriodEnd,
        },
        ipHash: ipHash || "0".repeat(64),
      });

      return row;
    });

    const effectiveTier = resolveEffectivePlanTier(
      updated.plan_tier,
      updated.plan_override_tier,
      updated.plan_override_expires_at,
    );
    const activeOverrideExpiresAt =
      updated.plan_override_tier &&
      updated.plan_override_expires_at &&
      updated.plan_override_expires_at.getTime() > Date.now()
        ? updated.plan_override_expires_at.toISOString()
        : null;

    return {
      status: {
        planTier: effectiveTier,
        extraTeamSeats:
          effectiveTier === "team"
            ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, updated.extra_team_seats ?? 0))
            : 0,
        planUpdatedAt: updated.plan_updated_at.toISOString(),
        planOverrideExpiresAt: activeOverrideExpiresAt,
        billingCustomerId: updated.billing_customer_id,
        billingSubscriptionId: updated.billing_subscription_id,
        providerName: this.providerName,
        devSimulatorEnabled: false,
      },
      liveSubscription,
    };
  }

  private async requireOwnedSubscription(
    userId: string,
    allowedStatuses: readonly string[],
  ): Promise<{
    subscriptionId: string;
    subObj: Record<string, unknown>;
  }> {
    const userRes = await query<{
      billing_customer_id: string | null;
      billing_subscription_id: string | null;
    }>(
      `SELECT billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new BillingActionError(404, "Account not found.");
    }

    let subId = user.billing_subscription_id;
    if (!subId && user.billing_customer_id) {
      const list = await this.getStripeJson<{ data?: unknown[] }>(
        `/v1/subscriptions?customer=${encodeURIComponent(user.billing_customer_id)}&status=active&limit=1`,
      ).catch(() => null);
      const first = list?.data?.[0] as { id?: unknown } | undefined;
      subId = asNonEmptyString(first?.id);
    }

    if (!subId) {
      throw new BillingActionError(
        400,
        "No active Stripe subscription was found for this account.",
      );
    }

    const subObj = await this.getStripeJson<Record<string, unknown>>(
      `/v1/subscriptions/${encodeURIComponent(subId)}?expand[]=default_payment_method&expand[]=items.data.price`,
    );

    const subCustomer =
      typeof subObj.customer === "string"
        ? asNonEmptyString(subObj.customer)
        : typeof subObj.customer === "object" && subObj.customer !== null
          ? asNonEmptyString((subObj.customer as { id?: unknown }).id)
          : null;
    if (
      user.billing_customer_id &&
      subCustomer &&
      user.billing_customer_id !== subCustomer
    ) {
      throw new BillingActionError(403, "Subscription ownership verification failed.");
    }

    const subStatus = asNonEmptyString(subObj.status) ?? "";
    if (!allowedStatuses.includes(subStatus)) {
      throw new BillingActionError(
        409,
        `Subscription is currently '${subStatus || "inactive"}' and cannot be modified here.`,
      );
    }

    return { subscriptionId: subId, subObj };
  }

  async syncSubscriptionFromStripe(
    userId: string,
    subscriptionId: string,
    ipHash?: string | null,
  ): Promise<{
    status: BillingSubscriptionStatus;
    liveSubscription: LiveSubscriptionDetails;
  }> {
    const userRes = await query<{ billing_customer_id: string | null }>(
      `SELECT billing_customer_id
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new BillingActionError(404, "Account not found.");
    }

    const subObj = await this.getStripeJson<Record<string, unknown>>(
      `/v1/subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=default_payment_method&expand[]=items.data.price`,
    );
    const meta =
      typeof subObj.metadata === "object" && subObj.metadata !== null
        ? (subObj.metadata as Record<string, unknown>)
        : {};
    const metaUserId = asNonEmptyString(meta.gateward_user_id);
    const subCustomer =
      typeof subObj.customer === "string"
        ? asNonEmptyString(subObj.customer)
        : typeof subObj.customer === "object" && subObj.customer !== null
          ? asNonEmptyString((subObj.customer as { id?: unknown }).id)
          : null;

    const ownsByUser = metaUserId === userId;
    const ownsByCustomer =
      Boolean(user.billing_customer_id) &&
      user.billing_customer_id === subCustomer;

    if (!ownsByUser && !ownsByCustomer) {
      throw new BillingActionError(403, "Subscription does not belong to this account.");
    }

    const subStatus = asNonEmptyString(subObj.status);
    if (subStatus !== "active" && subStatus !== "trialing") {
      throw new BillingActionError(
        409,
        "Your payment is still finalizing with Stripe. Refresh in a moment if your plan has not updated yet.",
      );
    }

    return this.persistSyncedSubscription(
      userId,
      subObj,
      "checkout_synced",
      ipHash,
    );
  }

  async changeSubscriptionPlan(
    userId: string,
    params: {
      targetTier: "pro" | "team";
      interval: "monthly" | "annual";
      extraSeats?: number;
      ipHash?: string | null;
    },
  ): Promise<{
    status: BillingSubscriptionStatus;
    liveSubscription: LiveSubscriptionDetails;
  }> {
    const normalizedExtra =
      params.targetTier === "team" && Number.isFinite(params.extraSeats)
        ? Math.max(
            0,
            Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(params.extraSeats ?? 0)),
          )
        : 0;

    const targetAllowance = getEffectiveOrgSeatAllowance(
      params.targetTier,
      normalizedExtra,
    );
    const occupiedSeats = await getMaxOwnedOrgOccupiedSeats(userId);
    if (occupiedSeats > targetAllowance) {
      throw new BillingActionError(
        409,
        `You currently have ${occupiedSeats} organization seats in use or pending. Remove members or keep at least ${occupiedSeats} seats before making this change.`,
      );
    }

    const targetBasePriceId = getStripePriceIdForTier(
      params.targetTier,
      process.env,
      params.interval,
    );
    if (!targetBasePriceId) {
      throw new BillingActionError(
        400,
        `${params.targetTier === "team" ? "Team" : "Pro"} (${params.interval}) billing is not configured in Stripe yet.`,
      );
    }

    const extraSeatPriceId =
      params.targetTier === "team" && normalizedExtra > 0
        ? getStripeExtraSeatPriceId(process.env, params.interval)
        : null;

    const { subscriptionId, subObj } = await this.requireOwnedSubscription(
      userId,
      ["active", "trialing"],
    );
    const items = extractSubscriptionItems(subObj).map((item) => ({
      id: item.id,
      priceId: item.priceId,
      quantity: item.quantity,
    }));

    const form = buildSubscriptionChangeFormParams({
      currentItems: items,
      targetTier: params.targetTier,
      targetBasePriceId,
      targetExtraSeats: normalizedExtra,
      extraSeatPriceId,
      userId,
      resumeIfCanceling: Boolean(subObj.cancel_at_period_end),
    });

    const updatedSub = await this.postStripeForm<Record<string, unknown>>(
      `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
      form,
    );

    return this.persistSyncedSubscription(
      userId,
      updatedSub,
      "plan_changed",
      params.ipHash,
    );
  }

  async updateTeamExtraSeats(
    userId: string,
    extraSeats: number,
    ipHash?: string | null,
  ): Promise<{
    status: BillingSubscriptionStatus;
    liveSubscription: LiveSubscriptionDetails;
  }> {
    const normalizedExtra = Number.isFinite(extraSeats)
      ? Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(extraSeats)))
      : 0;

    const occupiedSeats = await getMaxOwnedOrgOccupiedSeats(userId);
    const targetAllowance = getEffectiveOrgSeatAllowance("team", normalizedExtra);
    if (occupiedSeats > targetAllowance) {
      throw new BillingActionError(
        409,
        `You currently have ${occupiedSeats} organization seats in use or pending. Remove members or revoke invites before lowering Team capacity below ${occupiedSeats} seats.`,
      );
    }

    const { subscriptionId, subObj } = await this.requireOwnedSubscription(
      userId,
      ["active", "trialing"],
    );
    const currentDetails = parseStripeSubscriptionDetails(subObj);
    if (currentDetails.tier !== "team") {
      throw new BillingActionError(
        400,
        "Extra seats can only be adjusted while subscribed to the Team plan.",
      );
    }

    const rawItems = extractSubscriptionItems(subObj);
    const baseItem = rawItems.find(
      (i) => mapStripePriceIdToPlanTier(i.priceId) === "team",
    );
    const basePriceId =
      baseItem?.priceId ??
      getStripePriceIdForTier("team", process.env, currentDetails.interval);
    if (!basePriceId) {
      throw new BillingActionError(
        400,
        "Stripe Team plan price ID is not configured.",
      );
    }

    const extraSeatPriceId =
      normalizedExtra > 0
        ? getStripeExtraSeatPriceId(process.env, currentDetails.interval)
        : null;

    const form = buildSubscriptionChangeFormParams({
      currentItems: rawItems.map((item) => ({
        id: item.id,
        priceId: item.priceId,
        quantity: item.quantity,
      })),
      targetTier: "team",
      targetBasePriceId: basePriceId,
      targetExtraSeats: normalizedExtra,
      extraSeatPriceId,
      userId,
    });

    const updatedSub = await this.postStripeForm<Record<string, unknown>>(
      `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
      form,
    );

    return this.persistSyncedSubscription(
      userId,
      updatedSub,
      "seats_updated",
      ipHash,
    );
  }

  async setSubscriptionCancelAtPeriodEnd(
    userId: string,
    cancelAtPeriodEnd: boolean,
    ipHash?: string | null,
  ): Promise<{
    status: BillingSubscriptionStatus;
    liveSubscription: LiveSubscriptionDetails;
  }> {
    const { subscriptionId } = await this.requireOwnedSubscription(userId, [
      "active",
      "trialing",
      "past_due",
    ]);

    const form = new URLSearchParams();
    form.set("cancel_at_period_end", cancelAtPeriodEnd ? "true" : "false");
    form.set("expand[0]", "default_payment_method");
    form.set("expand[1]", "items.data.price");

    const updatedSub = await this.postStripeForm<Record<string, unknown>>(
      `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
      form,
    );

    return this.persistSyncedSubscription(
      userId,
      updatedSub,
      cancelAtPeriodEnd ? "cancel_scheduled" : "resumed",
      ipHash,
    );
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
