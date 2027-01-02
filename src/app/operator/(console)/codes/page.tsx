import type { Metadata } from "next";
import { listOperatorAccessCodes } from "@/lib/operator/access-codes";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { getSystemSettings } from "@/lib/operator/settings";
import { OperatorAccessCodesConsole } from "@/components/operator/OperatorAccessCodesConsole";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Access Codes",
};

export default async function OperatorAccessCodesPage() {
  await requireUnlockedOperatorPage("/operator/codes");
  const [initialData, initialSettings] = await Promise.all([
    listOperatorAccessCodes(),
    getSystemSettings(),
  ]);

  return (
    <OperatorAccessCodesConsole
      initialData={initialData}
      initialSettings={initialSettings}
    />
  );
}
