import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import {
  BillingNotConfiguredError,
  getBillingProvider,
  isDevBillingSimulatorEnabled,
} from "@/lib/billing/provider";
import {
  BillingActionError,
  isStripeConfigured,
  StripeBillingProvider,
} from "@/lib/billing/stripe";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const intentSchema = z.object({
  tier: z.enum(["pro", "team"]),
  interval: z.enum(["monthly", "annual"]).default("monthly"),
  extra_seats: z.number().int().min(0).max(250).default(0),
});

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = intentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid checkout tier or billing interval.",
      },
      400,
    );
  }

  const provider = getBillingProvider();
  if (provider.isDevSimulator || !isStripeConfigured()) {
    return jsonNoStore(
      {
        error: isDevBillingSimulatorEnabled()
          ? "Use the local plan switcher when dev billing simulation is active."
          : "Stripe billing is not configured in this environment.",
        code: "BILLING_NOT_CONFIGURED",
      },
      503,
    );
  }

  try {
    const stripe =
      provider instanceof StripeBillingProvider
        ? provider
        : new StripeBillingProvider();
    const intent = await stripe.createEmbeddedSubscriptionIntent(
      session.user.id,
      parsed.data.tier,
      parsed.data.interval,
      parsed.data.extra_seats,
    );

    return jsonNoStore({
      client_secret: intent.clientSecret,
      subscription_id: intent.subscriptionId,
      amount_due_cents: intent.amountDueCents,
      currency: intent.currency,
    });
  } catch (err) {
    if (err instanceof BillingActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    if (err instanceof BillingNotConfiguredError) {
      return jsonNoStore({ error: err.message, code: err.code }, 503);
    }
    return jsonNoStore(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unable to initialize Stripe subscription checkout.",
      },
      502,
    );
  }
}
