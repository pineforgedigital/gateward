import { notFound } from "next/navigation";
import { OperatorQueuesConsole } from "@/components/operator/OperatorQueuesConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import { getOperatorQueuesData } from "@/lib/operator/phase2-service";

export const dynamic = "force-dynamic";

export default async function OperatorQueuesPage() {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const initialData = await getOperatorQueuesData({ limit: 25, offset: 0 });
  return <OperatorQueuesConsole initialData={initialData} />;
}
