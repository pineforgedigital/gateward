import { redirect } from "next/navigation";
import { DeveloperConsole } from "@/components/developer/DeveloperConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface ActiveOrgOptionRow {
  id: string;
  name: string;
}

export default async function DeveloperPage() {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }

  const orgsRes = await query<ActiveOrgOptionRow>(
    `SELECT o.id, o.name
     FROM organizations o
     JOIN organization_members om ON om.organization_id = o.id
     WHERE om.user_id = $1
       AND om.status = 'active'
       AND om.role IN ('owner', 'admin')
     ORDER BY o.name ASC`,
    [session.user.id],
  );

  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-4">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Developer Platform
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-zinc-50">
          API Keys &amp; Signed Webhooks
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Generate scoped tokens for automated CLI transfers and register
          HMAC-SHA-256 webhook endpoints with strict SSRF protection.
        </p>
      </div>

      <DeveloperConsole organizations={orgsRes.rows} />
    </div>
  );
}
