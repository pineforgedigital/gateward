import type { Metadata } from "next";
import { OperatorAuditConsole } from "@/components/operator/OperatorAuditConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorAuditEvents } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Audit Log",
};

export default async function OperatorAuditPage() {
  await requireUnlockedOperatorPage("/operator/audit");
  const initialData = await listOperatorAuditEvents({ limit: 50, offset: 0 });
  return <OperatorAuditConsole initialData={initialData} />;
}
