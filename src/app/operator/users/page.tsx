import type { Metadata } from "next";
import { OperatorUsersConsole } from "@/components/operator/OperatorUsersConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorUsers } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Users & Billing",
};

export default async function OperatorUsersPage() {
  const session = await requireUnlockedOperatorPage("/operator/users");
  const initialData = await listOperatorUsers({ limit: 25, offset: 0 });
  return (
    <OperatorUsersConsole
      currentOperatorId={session.user.id}
      initialData={initialData}
    />
  );
}
