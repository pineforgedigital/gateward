import { DropboxesConsole } from "@/components/dropbox/DropboxesConsole";
import type { DropboxTabId } from "@/components/dropbox/types";
import { getCurrentSession } from "@/lib/auth/session";
import { loadOwnerDropboxesWorkspace } from "@/lib/dropboxes/queries";
import {
  listAccessibleMattersForUser,
  listAccessibleTemplatesForUser,
  loadUserOrgPoliciesSummary,
} from "@/lib/matters/server";

export const dynamic = "force-dynamic";

export default async function DropboxesPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string; matter?: string; tab?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const resolvedParams = await searchParams;
  const rawTab = resolvedParams.tab;
  const initialTab: DropboxTabId =
    rawTab === "inbound" || rawTab === "quorum" || rawTab === "templates"
      ? rawTab
      : "active";
  const [workspace, matters, templates] = await Promise.all([
    loadOwnerDropboxesWorkspace(session.user.id),
    listAccessibleMattersForUser(session.user.id),
    listAccessibleTemplatesForUser(session.user.id, "dropbox"),
  ]);
  const policiesSummary = await loadUserOrgPoliciesSummary(
    session.user.id,
    workspace.activeOrganizations.map((o) => o.id),
  );

  return (
    <DropboxesConsole
      initialDropboxes={workspace.dropboxes}
      initialInboundTransfers={workspace.inboundTransfers}
      activeOrganizations={workspace.activeOrganizations}
      initialMatters={matters}
      initialTemplates={templates}
      policiesSummary={policiesSummary}
      initialTemplateId={resolvedParams.template ?? null}
      initialMatterId={resolvedParams.matter ?? null}
      initialTab={initialTab}
      accountKeys={workspace.accountKeys}
      initialNowMs={workspace.nowMs}
      planTier={session.user.planTier}
    />
  );
}
