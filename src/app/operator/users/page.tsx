import { notFound } from "next/navigation";
import { OperatorUsersConsole } from "@/components/operator/OperatorUsersConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import { listOperatorUsers } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export default async function OperatorUsersPage() {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const initialData = await listOperatorUsers({ limit: 25, offset: 0 });
  return (
    <OperatorUsersConsole
      currentOperatorId={session.user.id}
      initialData={initialData}
    />
  );
}
