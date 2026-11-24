import { DropboxesConsole } from "@/components/dropbox/DropboxesConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { loadOwnerDropboxesWorkspace } from "@/lib/dropboxes/queries";

export const dynamic = "force-dynamic";

export default async function DropboxesPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const workspace = await loadOwnerDropboxesWorkspace(session.user.id);

  return (
    <DropboxesConsole
      initialDropboxes={workspace.dropboxes}
      initialInboundTransfers={workspace.inboundTransfers}
      activeOrganizations={workspace.activeOrganizations}
      accountKeys={workspace.accountKeys}
      initialNowMs={workspace.nowMs}
      planTier={session.user.planTier}
    />
  );
}
