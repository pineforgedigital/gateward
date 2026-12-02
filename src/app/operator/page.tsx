import { OperatorOverviewConsole } from "@/components/operator/OperatorOverviewConsole";
import { getOperatorOverview } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export default async function OperatorOverviewPage() {
  const overview = await getOperatorOverview();
  return <OperatorOverviewConsole initialOverview={overview} />;
}
