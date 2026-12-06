import type { Metadata } from "next";
import { OperatorOverviewConsole } from "@/components/operator/OperatorOverviewConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getOperatorOverview } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Overview & Controls",
};

export default async function OperatorOverviewPage() {
  await requireUnlockedOperatorPage("/operator");
  const overview = await getOperatorOverview();
  return (
    <OperatorOverviewConsole
      initialOverview={overview}
      serverTime={new Date().toISOString()}
    />
  );
}
