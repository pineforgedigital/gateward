import type { PoolClient } from "pg";
import {
  getStripeExtraSeatPriceId,
  getStripeWebhookSecret,
  isStripeExtraSeatPriceId,
  mapStripePriceIdToPlanTier,
} from "@/lib/billing/stripe";
import { verifyStripeWebhookSignature } from "@/lib/billing/stripe-signature";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  MAX_EXTRA_TEAM_SEATS,
  type PlanTier,
  PLAN_TIERS,
} from "@/lib/entitlements/plans";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const MAX_STRIPE_WEBHOOK_BODY_BYTES = 262_144; // 256 KiB

class PayloadTooLargeError extends Error {}

async function readBoundedWebhookText(
  request: Request,
  maxBytes: number,
): Promise<string> {
  const contentLengthRaw = request.headers.get("content-length");
  if (contentLengthRaw !== null) {
    const contentLength = Number.parseInt(contentLengthRaw, 10);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new PayloadTooLargeError("Webhook payload exceeds maximum size.");
    }
  }

  if (!request.body) {
    const fallback = await request.text();
    if (Buffer.byteLength(fallback, "utf8") > maxBytes) {
      throw new PayloadTooLargeError("Webhook payload exceeds maximum size.");
    }
    return fallback;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new PayloadTooLargeError("Webhook payload exceeds maximum size.");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

interface StripeEventEnvelope {
  id?: unknown;
  type?: unknown;
  data?: {
    object?: Record<string, unknown>;
  };
}

interface LockedUserBillingRow {
  id: string;
  plan_tier: string;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function asPlanTier(value: unknown): PlanTier | null {
  const s = asNonEmptyString(value);
  if (s && (PLAN_TIERS as readonly string[]).includes(s)) {
    return s as PlanTier;
  }
  return null;
}

function extractStripeCustomerId(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (typeof value === "object" && value !== null && "id" in value) {
    return asNonEmptyString((value as { id?: unknown }).id);
  }
  return null;
}

function extractStripeSubscriptionPriceId(
  obj: Record<string, unknown>,
): string | null {
  const items = obj.items as { data?: unknown[] } | undefined;
  if (!Array.isArray(items?.data) || items.data.length === 0) {
    return null;
  }
  for (const rawItem of items.data) {
    const item = rawItem as { price?: { id?: unknown } } | undefined;
    const id = asNonEmptyString(item?.price?.id);
    if (id && mapStripePriceIdToPlanTier(id)) {
      return id;
    }
  }
  const first = items.data[0] as { price?: { id?: unknown } } | undefined;
  return asNonEmptyString(first?.price?.id);
}

function parseExtraSeatsMetadata(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, Math.floor(value)));
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, parsed));
  }
  return 0;
}

function extractStripeExtraSeats(obj: Record<string, unknown>): number | null {
  const items = obj.items as { data?: unknown[] } | undefined;
  if (!Array.isArray(items?.data) || items.data.length === 0) {
    return null;
  }
  let extraSeatsTotal = 0;
  let foundExtraItem = false;
  for (const rawItem of items.data) {
    const item = rawItem as
      | { price?: { id?: unknown }; quantity?: unknown }
      | undefined;
    const priceId = asNonEmptyString(item?.price?.id);
    if (isStripeExtraSeatPriceId(priceId)) {
      foundExtraItem = true;
      const qty =
        typeof item?.quantity === "number" && Number.isFinite(item.quantity)
          ? Math.max(0, Math.floor(item.quantity))
          : 0;
      extraSeatsTotal += qty;
    }
  }
  if (!foundExtraItem) {
    return 0;
  }
  return Math.max(0, Math.min(MAX_EXTRA_TEAM_SEATS, extraSeatsTotal));
}

async function findAndLockTargetUser(
  client: PoolClient,
  params: {
    userId: string | null;
    subscriptionId: string | null;
    customerId: string | null;
  },
): Promise<LockedUserBillingRow | null> {
  if (params.userId) {
    const byId = await client.query<LockedUserBillingRow>(
      `SELECT id, plan_tier, billing_customer_id, billing_subscription_id
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [params.userId],
    );
    if (byId.rows[0]) return byId.rows[0];
  }
  if (params.subscriptionId) {
    const bySub = await client.query<LockedUserBillingRow>(
      `SELECT id, plan_tier, billing_customer_id, billing_subscription_id
       FROM users
       WHERE billing_subscription_id = $1
       FOR UPDATE`,
      [params.subscriptionId],
    );
    if (bySub.rows[0]) return bySub.rows[0];
  }
  if (params.customerId) {
    const byCust = await client.query<LockedUserBillingRow>(
      `SELECT id, plan_tier, billing_customer_id, billing_subscription_id
       FROM users
       WHERE billing_customer_id = $1
       FOR UPDATE`,
      [params.customerId],
    );
    if (byCust.rows[0]) return byCust.rows[0];
  }
  return null;
}

export async function POST(request: Request): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.stripeWebhook);
  if (limited) return limited;

  const webhookSecret = getStripeWebhookSecret();
  if (!webhookSecret) {
    return jsonNoStore(
      { error: "Stripe webhook secret is not configured on this server." },
      503,
    );
  }

  let rawBody: string;
  try {
    rawBody = await readBoundedWebhookText(
      request,
      MAX_STRIPE_WEBHOOK_BODY_BYTES,
    );
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return jsonNoStore({ error: err.message }, 413);
    }
    return jsonNoStore({ error: "Unable to read webhook payload body." }, 400);
  }

  const signatureHeader = request.headers.get("stripe-signature");
  const sigCheck = await verifyStripeWebhookSignature(
    webhookSecret,
    rawBody,
    signatureHeader,
  );
  if (!sigCheck.ok) {
    return jsonNoStore({ error: sigCheck.reason }, 400);
  }

  let event: StripeEventEnvelope;
  try {
    event = JSON.parse(rawBody) as StripeEventEnvelope;
  } catch {
    return jsonNoStore({ error: "Invalid JSON webhook payload." }, 400);
  }

  const eventId = asNonEmptyString(event.id);
  const eventType = asNonEmptyString(event.type);
  const obj =
    typeof event.data?.object === "object" && event.data.object !== null
      ? event.data.object
      : null;

  if (!eventId || !eventType || !obj) {
    return jsonNoStore(
      { error: "Webhook event is missing id, type, or data.object." },
      400,
    );
  }

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const dedupRes = await client.query<{ event_id: string }>(
      `INSERT INTO billing_webhook_events (event_id, provider, event_type)
       VALUES ($1, 'stripe', $2)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [eventId, eventType],
    );

    if (dedupRes.rowCount !== 1) {
      return { duplicate: true, handled: false, userId: null };
    }

    const metadata =
      typeof obj.metadata === "object" && obj.metadata !== null
        ? (obj.metadata as Record<string, unknown>)
        : {};
    const metaUserId = asNonEmptyString(metadata.gateward_user_id);
    const metaTier = asPlanTier(metadata.target_tier);
    const customerId = extractStripeCustomerId(obj.customer);

    if (eventType === "checkout.session.completed") {
      const clientRefUserId = asNonEmptyString(obj.client_reference_id);
      const subscriptionId = asNonEmptyString(obj.subscription);
      const paymentStatus = asNonEmptyString(obj.payment_status);
      const targetUser = await findAndLockTargetUser(client, {
        userId: metaUserId ?? clientRefUserId,
        subscriptionId,
        customerId,
      });

      if (!targetUser) {
        return { duplicate: false, handled: false, userId: null };
      }

      if (
        paymentStatus &&
        paymentStatus !== "paid" &&
        paymentStatus !== "no_payment_required"
      ) {
        return { duplicate: false, handled: false, userId: targetUser.id };
      }

      if (
        targetUser.billing_subscription_id &&
        subscriptionId &&
        targetUser.billing_subscription_id !== subscriptionId
      ) {
        return { duplicate: false, handled: false, userId: targetUser.id };
      }

      const nextTier: PlanTier =
        metaTier && metaTier !== "free" ? metaTier : "pro";
      const nextExtraSeats =
        nextTier === "team" ? parseExtraSeatsMetadata(metadata.extra_seats) : 0;

      await client.query(
        `UPDATE users
         SET plan_tier = $2,
             extra_team_seats = $5,
             billing_customer_id = COALESCE($3, billing_customer_id),
             billing_subscription_id = COALESCE($4, billing_subscription_id),
             plan_updated_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [targetUser.id, nextTier, customerId, subscriptionId, nextExtraSeats],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: targetUser.id,
        actorUserId: targetUser.id,
        eventType: "billing.plan_changed",
        targetId: eventId,
        metadata: {
          provider: "stripe",
          event_type: eventType,
          previous_tier: targetUser.plan_tier,
          next_tier: nextTier,
          extra_seats: nextExtraSeats,
        },
        ipHash,
      });

      return { duplicate: false, handled: true, userId: targetUser.id };
    }

    if (eventType === "customer.subscription.updated") {
      const subscriptionId = asNonEmptyString(obj.id);
      const subscriptionStatus = asNonEmptyString(obj.status);
      const targetUser = await findAndLockTargetUser(client, {
        userId: metaUserId,
        subscriptionId,
        customerId,
      });

      if (!targetUser) {
        return { duplicate: false, handled: false, userId: null };
      }

      const priceTier = mapStripePriceIdToPlanTier(
        extractStripeSubscriptionPriceId(obj),
      );
      const isStaleSubscriptionEvent =
        Boolean(targetUser.billing_subscription_id) &&
        Boolean(subscriptionId) &&
        targetUser.billing_subscription_id !== subscriptionId;

      if (isStaleSubscriptionEvent) {
        return { duplicate: false, handled: false, userId: targetUser.id };
      }

      const isInactive =
        subscriptionStatus === "canceled" ||
        subscriptionStatus === "unpaid" ||
        subscriptionStatus === "incomplete_expired";
      const isPendingActivation =
        subscriptionStatus === "incomplete" ||
        subscriptionStatus === "paused";

      const currentTier = asPlanTier(targetUser.plan_tier) ?? "free";
      const nextTier: PlanTier = isInactive
        ? "free"
        : isPendingActivation
          ? currentTier
          : (priceTier ?? metaTier ?? currentTier);
      const itemExtraSeats = extractStripeExtraSeats(obj);
      const hasExtraSeatPriceConfigured = Boolean(
        getStripeExtraSeatPriceId(process.env, "monthly") ||
          getStripeExtraSeatPriceId(process.env, "annual"),
      );
      const nextExtraSeats =
        nextTier === "team"
          ? itemExtraSeats !== null && hasExtraSeatPriceConfigured
            ? itemExtraSeats
            : parseExtraSeatsMetadata(metadata.extra_seats)
          : 0;

      await client.query(
        `UPDATE users
         SET plan_tier = $2,
             extra_team_seats = $5,
             billing_customer_id = COALESCE($3, billing_customer_id),
             billing_subscription_id = $4,
             plan_updated_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [
          targetUser.id,
          nextTier,
          customerId,
          isInactive ? null : subscriptionId,
          nextExtraSeats,
        ],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: targetUser.id,
        actorUserId: targetUser.id,
        eventType: "billing.plan_changed",
        targetId: eventId,
        metadata: {
          provider: "stripe",
          event_type: eventType,
          previous_tier: targetUser.plan_tier,
          next_tier: nextTier,
          extra_seats: nextExtraSeats,
        },
        ipHash,
      });

      return { duplicate: false, handled: true, userId: targetUser.id };
    }

    if (eventType === "customer.subscription.deleted") {
      const subscriptionId = asNonEmptyString(obj.id);
      const targetUser = await findAndLockTargetUser(client, {
        userId: metaUserId,
        subscriptionId,
        customerId,
      });

      if (!targetUser) {
        return { duplicate: false, handled: false, userId: null };
      }

      if (
        targetUser.billing_subscription_id &&
        subscriptionId &&
        targetUser.billing_subscription_id !== subscriptionId
      ) {
        return { duplicate: false, handled: false, userId: targetUser.id };
      }

      await client.query(
        `UPDATE users
         SET plan_tier = 'free',
             extra_team_seats = 0,
             billing_customer_id = COALESCE($2, billing_customer_id),
             billing_subscription_id = NULL,
             plan_updated_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [targetUser.id, customerId],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: targetUser.id,
        actorUserId: targetUser.id,
        eventType: "billing.plan_changed",
        targetId: eventId,
        metadata: {
          provider: "stripe",
          event_type: eventType,
          previous_tier: targetUser.plan_tier,
          next_tier: "free",
        },
        ipHash,
      });

      return { duplicate: false, handled: true, userId: targetUser.id };
    }

    return { duplicate: false, handled: false, userId: null };
  });

  return jsonNoStore({
    received: true,
    duplicate: outcome.duplicate,
    event_type: eventType,
    handled: outcome.handled,
  });
}
