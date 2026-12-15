import type { Metadata } from "next";
import { listOperatorAccessCodes } from "@/lib/operator/access-codes";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { OperatorAccessCodesConsole } from "@/components/operator/OperatorAccessCodesConsole";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Access Codes",
};

export default async function OperatorAccessCodesPage() {
  await requireUnlockedOperatorPage("/operator/codes");
  const initialData = await listOperatorAccessCodes();

  return <OperatorAccessCodesConsole initialData={initialData} />;
}
