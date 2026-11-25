import { DeveloperConsole } from "@/components/developer/DeveloperConsole";
import { SectionHeader } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DeveloperPage() {
  const session = await getCurrentSession();
  if (!session) return null;

  const orgsRes = await query<{ id: string; name: string }>(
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
      <SectionHeader
        as="h1"
        eyebrow="Developer Platform"
        title="API Keys & Signed Webhooks"
        description="Generate scoped tokens for automated CLI transfers and register HMAC-SHA-256 webhook endpoints with strict SSRF protection."
      />

      <DeveloperConsole organizations={orgsRes.rows} />
    </div>
  );
}
