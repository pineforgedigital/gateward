import { BillingConsole } from "@/components/billing/BillingConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { getBillingProvider } from "@/lib/billing/provider";
import { getUserUsageSummary } from "@/lib/entitlements/enforce";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const provider = getBillingProvider();
  const [status, usage] = await Promise.all([
    provider.getSubscriptionStatus(session.user.id),
    getUserUsageSummary(session.user.id),
  ]);

  const stripePublishableKey =
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || null;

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
    />
  );
}
