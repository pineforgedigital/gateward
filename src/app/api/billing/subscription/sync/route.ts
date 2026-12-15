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
import { getUserUsageSummary } from "@/lib/entitlements/enforce";
import {
  getEffectiveOrgSeatAllowance,
  getPlanLimits,
} from "@/lib/entitlements/plans";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const syncSchema = z.object({
  subscription_id: z.string().trim().min(4).max(128),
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

  const parsed = syncSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid Stripe subscription ID.",
      },
      400,
    );
  }

  const provider = getBillingProvider();
  if (provider.isDevSimulator || !isStripeConfigured()) {
    return jsonNoStore(
      {
        error: isDevBillingSimulatorEnabled()
          ? "Subscription sync is only used when live Stripe billing is enabled."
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
    const { status, liveSubscription } =
      await stripe.syncSubscriptionFromStripe(
        session.user.id,
        parsed.data.subscription_id,
        hashClientIp(request),
      );
    const usage = await getUserUsageSummary(session.user.id);

    return jsonNoStore({
      plan_tier: status.planTier,
      extra_team_seats: status.extraTeamSeats,
      seat_allowance: getEffectiveOrgSeatAllowance(
        status.planTier,
        status.extraTeamSeats,
      ),
      plan_updated_at: status.planUpdatedAt,
      limits: getPlanLimits(status.planTier),
      usage,
      live_subscription: liveSubscription,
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
            : "Unable to synchronize Stripe subscription status.",
      },
      502,
    );
  }
}
