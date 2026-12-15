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
  MAX_EXTRA_TEAM_SEATS,
} from "@/lib/entitlements/plans";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const manageSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("change_plan"),
    tier: z.enum(["pro", "team"]),
    interval: z.enum(["monthly", "annual"]).default("monthly"),
    extra_seats: z.number().int().min(0).max(MAX_EXTRA_TEAM_SEATS).default(0),
  }),
  z.object({
    action: z.literal("update_seats"),
    extra_seats: z.number().int().min(0).max(MAX_EXTRA_TEAM_SEATS),
  }),
  z.object({
    action: z.literal("cancel"),
  }),
  z.object({
    action: z.literal("resume"),
  }),
]);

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

  const parsed = manageSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid subscription management request.",
      },
      400,
    );
  }

  const provider = getBillingProvider();
  if (provider.isDevSimulator || !isStripeConfigured()) {
    return jsonNoStore(
      {
        error: isDevBillingSimulatorEnabled()
          ? "Use the local billing simulator when dev billing simulation is active."
          : "Stripe billing is not configured in this environment.",
        code: "BILLING_NOT_CONFIGURED",
      },
      503,
    );
  }

  const stripe =
    provider instanceof StripeBillingProvider
      ? provider
      : new StripeBillingProvider();
  const ipHash = hashClientIp(request);

  try {
    let result;
    switch (parsed.data.action) {
      case "change_plan":
        result = await stripe.changeSubscriptionPlan(session.user.id, {
          targetTier: parsed.data.tier,
          interval: parsed.data.interval,
          extraSeats: parsed.data.extra_seats,
          ipHash,
        });
        break;
      case "update_seats":
        result = await stripe.updateTeamExtraSeats(
          session.user.id,
          parsed.data.extra_seats,
          ipHash,
        );
        break;
      case "cancel":
        result = await stripe.setSubscriptionCancelAtPeriodEnd(
          session.user.id,
          true,
          ipHash,
        );
        break;
      case "resume":
        result = await stripe.setSubscriptionCancelAtPeriodEnd(
          session.user.id,
          false,
          ipHash,
        );
        break;
    }

    const usage = await getUserUsageSummary(session.user.id);

    return jsonNoStore({
      plan_tier: result.status.planTier,
      extra_team_seats: result.status.extraTeamSeats,
      seat_allowance: getEffectiveOrgSeatAllowance(
        result.status.planTier,
        result.status.extraTeamSeats,
      ),
      plan_updated_at: result.status.planUpdatedAt,
      limits: getPlanLimits(result.status.planTier),
      usage,
      live_subscription: result.liveSubscription,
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
            : "Unable to update Stripe subscription.",
      },
      502,
    );
  }
}
