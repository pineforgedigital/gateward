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

interface OperatorUsersPageProps {
  searchParams?: Promise<{ q?: string | string[] }>;
}

export default async function OperatorUsersPage({
  searchParams,
}: OperatorUsersPageProps) {
  const session = await requireUnlockedOperatorPage("/operator/users");
  const resolved = searchParams ? await searchParams : undefined;
  const rawQ = Array.isArray(resolved?.q) ? resolved?.q[0] : resolved?.q;
  const initialQuery = (rawQ ?? "").trim().slice(0, 120);
  const [initialOperators, initialData] = await Promise.all([
    listPinnedOperatorAccounts(),
    listOperatorUsers({
      q: initialQuery,
      limit: 25,
      offset: 0,
      excludeOperators: true,
    }),
  ]);
  return (
    <OperatorUsersConsole
      currentOperatorId={session.user.id}
      initialOperators={initialOperators}
      initialData={initialData}
      initialQuery={initialQuery}
    />
  );
}
