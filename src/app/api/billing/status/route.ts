import { getCurrentSession } from "@/lib/auth/session";
import { getBillingProvider } from "@/lib/billing/provider";
import { getUserUsageSummary } from "@/lib/entitlements/enforce";
import {
  getEffectiveOrgSeatAllowance,
  getPlanLimits,
} from "@/lib/entitlements/plans";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const provider = getBillingProvider();
  const [status, usage] = await Promise.all([
    provider.getSubscriptionStatus(session.user.id),
    getUserUsageSummary(session.user.id),
  ]);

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
    dev_simulator_enabled: status.devSimulatorEnabled,
    billing_provider: status.providerName,
  });
}
