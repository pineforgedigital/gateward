import { notFound } from "next/navigation";
import { OperatorOrgsConsole } from "@/components/operator/OperatorOrgsConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import { listOperatorOrgs } from "@/lib/operator/phase2-service";

export const dynamic = "force-dynamic";

export default async function OperatorOrgsPage() {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const initialData = await listOperatorOrgs({ limit: 25, offset: 0 });
  return <OperatorOrgsConsole initialData={initialData} />;
}
