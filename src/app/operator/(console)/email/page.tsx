import type { Metadata } from "next";
import { OperatorEmailConsole } from "@/components/operator/OperatorEmailConsole";
import { getOperatorEmailBroadcastOverview } from "@/lib/operator/announcements";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorUsers } from "@/lib/operator/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Email Broadcasts",
};

export default async function OperatorEmailPage() {
  const session = await requireUnlockedOperatorPage("/operator/email");
  const [overview, initialUsers] = await Promise.all([
    getOperatorEmailBroadcastOverview(),
    listOperatorUsers({ limit: 25, offset: 0 }),
  ]);

  return (
    <OperatorEmailConsole
      operatorEmail={session.user.email}
      initialOverview={overview}
      initialUsers={initialUsers}
    />
  );
}
