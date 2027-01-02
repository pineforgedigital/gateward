import type { Metadata } from "next";
import { OperatorUsersConsole } from "@/components/operator/OperatorUsersConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import {
  listOperatorUsers,
  listPinnedOperatorAccounts,
} from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Users & Billing",
};

export default async function OperatorUsersPage() {
  const session = await requireUnlockedOperatorPage("/operator/users");
  const [initialOperators, initialData] = await Promise.all([
    listPinnedOperatorAccounts(),
    listOperatorUsers({ limit: 25, offset: 0, excludeOperators: true }),
  ]);
  return (
    <OperatorUsersConsole
      currentOperatorId={session.user.id}
      initialOperators={initialOperators}
      initialData={initialData}
    />
  );
}
