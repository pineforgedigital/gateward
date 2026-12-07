import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import {
  getBillingProvider,
  isDevBillingSimulatorEnabled,
} from "@/lib/billing/provider";
import { getUserUsageSummary } from "@/lib/entitlements/enforce";
import {
  getEffectiveOrgSeatAllowance,
  getPlanLimits,
  MAX_EXTRA_TEAM_SEATS,
  PLAN_TIERS,
} from "@/lib/entitlements/plans";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const devSwitchSchema = z.object({
  tier: z.enum(PLAN_TIERS),
  extra_seats: z.number().int().min(0).max(MAX_EXTRA_TEAM_SEATS).default(0),
});

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  if (!isDevBillingSimulatorEnabled()) {
    return jsonNoStore(
      { error: "Local billing simulator is disabled in this environment." },
      403,
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = devSwitchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid plan tier requested.",
      },
      400,
    );
  }

  const provider = getBillingProvider();
  if (!provider.switchPlanDev) {
    return jsonNoStore(
      { error: "Dev plan switching is not supported by active provider." },
      403,
    );
  }

  const status = await provider.switchPlanDev(
    session.user.id,
    parsed.data.tier,
    parsed.data.extra_seats,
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
    dev_simulator_enabled: true,
    billing_provider: status.providerName,
  });
}
