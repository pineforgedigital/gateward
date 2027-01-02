import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import { PricingSection } from "@/components/public/PricingSection";
import { getCurrentSession } from "@/lib/auth/session";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import { getEffectiveSystemSettingsForSession } from "@/lib/operator/sandbox";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/pricing",
  title: "Pricing | Gateward",
  description:
    "Start free during Open Beta with full browser encryption, and compare Free, Pro, and Team limits for Gateward.",
});

export default async function PricingPage() {
  const session = await getCurrentSession();
  const { settings } = await getEffectiveSystemSettingsForSession(session);

  return (
    <PricingSection
      isAuthenticated={Boolean(session)}
      openBetaMode={isFreeOpenBetaEnabled()}
      showPublicPricing={settings.showPublicPricing}
      showBillingIntervalToggle={settings.showBillingIntervalToggle}
      earlyAccessRequestsEnabled={settings.earlyAccessRequestsEnabled}
    />
  );
}
