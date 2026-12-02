import { OperatorConsole } from "@/components/operator/OperatorConsole";
import { getOperatorOverview, listAbuseReports } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export default async function OperatorSafetyPage() {
  const [overview, reports] = await Promise.all([
    getOperatorOverview(),
    listAbuseReports({ status: "open", limit: 50 }),
  ]);

  return (
    <OperatorConsole initialOverview={overview} initialReports={reports} />
  );
}
