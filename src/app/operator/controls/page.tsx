import type { Metadata } from "next";
import { OperatorSiteControlsConsole } from "@/components/operator/OperatorSiteControlsConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getSystemSettings } from "@/lib/operator/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Site Controls",
};

export default async function OperatorSiteControlsPage() {
  await requireUnlockedOperatorPage("/operator/controls");
  const settings = await getSystemSettings();

  return (
    <OperatorSiteControlsConsole
      initialSettings={settings}
      serverTime={new Date().toISOString()}
    />
  );
}
