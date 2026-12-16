import { BillingConsole } from "@/components/billing/BillingConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { getBillingProvider, isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import {
  getMaxOwnedOrgOccupiedSeats,
  getStripeBillingCapabilities,
  StripeBillingProvider,
} from "@/lib/billing/stripe";
import { getUserUsageSummary } from "@/lib/entitlements/enforce";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const provider = getBillingProvider();
  const openBetaMode = isFreeOpenBetaEnabled();
  const [status, usage, occupiedOrgSeats, liveSubscription] = await Promise.all([
    provider.getSubscriptionStatus(session.user.id),
    getUserUsageSummary(session.user.id),
    getMaxOwnedOrgOccupiedSeats(session.user.id),
    !openBetaMode && provider instanceof StripeBillingProvider
      ? provider.getLiveSubscriptionDetails(session.user.id)
      : Promise.resolve(null),
  ]);

  const stripePublishableKey = openBetaMode
    ? null
    : process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;
  const billingCapabilities = getStripeBillingCapabilities();

  return (
    <BillingConsole
      initialPlanTier={status.planTier}
      initialExtraTeamSeats={status.extraTeamSeats}
      initialPlanUpdatedAt={status.planUpdatedAt}
      initialUsage={usage}
      devSimulatorEnabled={status.devSimulatorEnabled}
      billingProviderName={status.providerName}
      hasBillingCustomer={Boolean(status.billingCustomerId)}
      stripePublishableKey={stripePublishableKey}
      initialLiveSubscription={liveSubscription}
      occupiedOrgSeats={occupiedOrgSeats}
      billingCapabilities={billingCapabilities}
      openBetaMode={openBetaMode}
    />
  );
}
