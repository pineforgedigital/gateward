import type { Metadata } from "next";
import { OperatorOrgsConsole } from "@/components/operator/OperatorOrgsConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorOrgs } from "@/lib/operator/phase2-service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Organizations",
};

export default async function OperatorOrgsPage() {
  await requireUnlockedOperatorPage("/operator/orgs");
  const initialData = await listOperatorOrgs({ limit: 25, offset: 0 });
  return <OperatorOrgsConsole initialData={initialData} />;
}
