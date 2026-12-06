import type { Metadata } from "next";
import { OperatorResourcesConsole } from "@/components/operator/OperatorResourcesConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorResources } from "@/lib/operator/phase2-service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Resources",
};

export default async function OperatorResourcesPage() {
  await requireUnlockedOperatorPage("/operator/resources");
  const initialData = await listOperatorResources({
    kind: "transfer",
    limit: 25,
    offset: 0,
  });
  return <OperatorResourcesConsole initialData={initialData} />;
}
