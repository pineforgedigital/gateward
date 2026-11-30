import { notFound } from "next/navigation";
import { OperatorConsole } from "@/components/operator/OperatorConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import { getOperatorOverview, listAbuseReports } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export default async function OperatorPage() {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const [initialOverview, initialReports] = await Promise.all([
    getOperatorOverview(),
    listAbuseReports({ status: "open", limit: 50 }),
  ]);

  return (
    <OperatorConsole
      initialOverview={initialOverview}
      initialReports={initialReports}
    />
  );
}
