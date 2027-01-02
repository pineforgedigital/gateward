import { BillingConsole } from "@/components/billing/BillingConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { getBillingProvider, isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import {
  getMaxOwnedOrgOccupiedSeats,
  getStripeBillingCapabilities,
  StripeBillingProvider,
} from "@/lib/billing/stripe";
import { getUserUsageSummary } from "@/lib/entitlements/enforce";
import { listUnclaimedAssignedAccessCodesForUser } from "@/lib/operator/access-codes";
import { getEffectiveSystemSettingsForSession } from "@/lib/operator/sandbox";

export const dynamic = "force-dynamic";

interface BillingPageProps {
  searchParams?: Promise<{ code?: string | string[] }>;
}

export default async function BillingPage({ searchParams }: BillingPageProps) {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const rawCode = Array.isArray(resolvedParams?.code)
    ? resolvedParams?.code[0]
    : resolvedParams?.code;
  const initialAccessCode = (rawCode ?? "").trim().slice(0, 32);

  const provider = getBillingProvider();
  const openBetaMode = isFreeOpenBetaEnabled();
  const [status, usage, occupiedOrgSeats, liveSubscription, { settings }] =
    await Promise.all([
      provider.getSubscriptionStatus(session.user.id),
      getUserUsageSummary(session.user.id),
      getMaxOwnedOrgOccupiedSeats(session.user.id),
      !openBetaMode && provider instanceof StripeBillingProvider
        ? provider.getLiveSubscriptionDetails(session.user.id)
        : Promise.resolve(null),
      getEffectiveSystemSettingsForSession(session),
    ]);

  const unclaimedTrialCodes = settings.accessCodesEnabled
    ? await listUnclaimedAssignedAccessCodesForUser(session.user.id)
    : [];

  const stripePublishableKey = openBetaMode
    ? null
    : process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;
  const billingCapabilities = getStripeBillingCapabilities();

  return (
    <BillingConsole
      initialPlanTier={status.planTier}
      initialExtraTeamSeats={status.extraTeamSeats}
      initialPlanUpdatedAt={status.planUpdatedAt}
      initialPlanOverrideExpiresAt={status.planOverrideExpiresAt ?? null}
      initialUsage={usage}
      devSimulatorEnabled={status.devSimulatorEnabled}
      billingProviderName={status.providerName}
      hasBillingCustomer={Boolean(status.billingCustomerId)}
      stripePublishableKey={stripePublishableKey}
      initialLiveSubscription={liveSubscription}
      occupiedOrgSeats={occupiedOrgSeats}
      billingCapabilities={billingCapabilities}
      openBetaMode={openBetaMode}
      showPublicPricing={settings.showPublicPricing}
      showBillingIntervalToggle={settings.showBillingIntervalToggle}
      accessCodesEnabled={settings.accessCodesEnabled}
      earlyAccessRequestsEnabled={settings.earlyAccessRequestsEnabled}
      initialAccessCode={initialAccessCode}
      unclaimedTrialCodes={unclaimedTrialCodes}
    />
  );
}
