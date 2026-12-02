import { notFound } from "next/navigation";
import { OperatorResourcesConsole } from "@/components/operator/OperatorResourcesConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import { listOperatorResources } from "@/lib/operator/phase2-service";

export const dynamic = "force-dynamic";

export default async function OperatorResourcesPage() {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const initialData = await listOperatorResources({
    kind: "transfer",
    limit: 25,
    offset: 0,
  });

  return <OperatorResourcesConsole initialData={initialData} />;
}
