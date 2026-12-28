import Link from "next/link";
import { DeveloperConsole } from "@/components/developer/DeveloperConsole";
import { PageGuide, SectionHeader } from "@/components/ui";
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
        eyebrow="Integrations & automation"
        title="API & Integrations"
        description="Connect Gateward to Slack, Microsoft Teams, Zapier, or your own scripts without exposing files or keys."
        actions={
          <Link
            href="/docs"
            className="inline-flex items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
          >
            Full API &amp; CLI docs
          </Link>
        }
      />

      <PageGuide
        storageKey="developer"
        defaultOpen={false}
        summary="Optional — built for developers and IT teams connecting Gateward to Slack, Microsoft Teams, Zapier, or automated scripts. Everyday sending works right from the sidebar."
        steps={[
          {
            title: "Create a scoped API key",
            detail: "Grant only the permissions your script or integration needs.",
          },
          {
            title: "Connect a webhook",
            detail: "Receive instant notifications when files are uploaded, opened, or deleted.",
          },
          {
            title: "Try a recipe or CLI",
            detail: "Copy ready-made Slack, Teams, Zapier, or terminal commands.",
          },
        ]}
        compareNote="Need full endpoint references?"
        compareLinks={[{ label: "Open API & CLI Docs", href: "/docs" }]}
      />

      <DeveloperConsole organizations={orgsRes.rows} />
    </div>
  );
}
