import type { Metadata } from "next";
import { OperatorSiteControlsConsole } from "@/components/operator/OperatorSiteControlsConsole";
import {
  isDevBillingSimulatorEnabled,
  isFreeOpenBetaEnabled,
} from "@/lib/billing/provider";
import { isStripeConfigured } from "@/lib/billing/stripe";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getSystemSettings } from "@/lib/operator/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Site Controls",
};

export default async function OperatorSiteControlsPage() {
  await requireUnlockedOperatorPage("/operator/controls");
  const settings = await getSystemSettings();
  const billingMode = {
    openBetaEnabled: isFreeOpenBetaEnabled(),
    explicitBetaEnvFlag:
      process.env.BILLING_OPEN_BETA_MODE?.trim().toLowerCase() === "true",
    stripeConfigured: isStripeConfigured(),
    devSimulatorEnabled: isDevBillingSimulatorEnabled(),
  };

  return (
    <OperatorSiteControlsConsole
      initialSettings={settings}
      billingMode={billingMode}
      serverTime={new Date().toISOString()}
    />
  );
}
