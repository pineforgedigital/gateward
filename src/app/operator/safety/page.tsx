import type { Metadata } from "next";
import { OperatorBlocklistPanel } from "@/components/operator/OperatorBlocklistPanel";
import { OperatorConsole } from "@/components/operator/OperatorConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorBlocklist } from "@/lib/operator/blocklist";
import { getOperatorOverview, listAbuseReports } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Safety & Takedowns",
};

export default async function OperatorSafetyPage() {
  await requireUnlockedOperatorPage("/operator/safety");
  const [overview, reports, blocklist] = await Promise.all([
    getOperatorOverview(),
    listAbuseReports({ status: "open", limit: 50 }),
    listOperatorBlocklist({ limit: 50, offset: 0 }),
  ]);

  return (
    <div className="space-y-10">
      <OperatorConsole initialOverview={overview} initialReports={reports} />
      <OperatorBlocklistPanel initialData={blocklist} />
    </div>
  );
}
