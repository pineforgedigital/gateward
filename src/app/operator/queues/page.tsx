import type { Metadata } from "next";
import { OperatorQueuesConsole } from "@/components/operator/OperatorQueuesConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getOperatorQueuesData } from "@/lib/operator/phase2-service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Worker & Queues",
};

export default async function OperatorQueuesPage() {
  await requireUnlockedOperatorPage("/operator/queues");
  const initialData = await getOperatorQueuesData({ limit: 25, offset: 0 });
  return <OperatorQueuesConsole initialData={initialData} />;
}
