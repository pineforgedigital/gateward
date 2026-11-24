import { TeamConsole } from "@/components/team/TeamConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { loadUserOrganizationsWorkspace } from "@/lib/orgs/queries";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const workspace = await loadUserOrganizationsWorkspace(session.user.id);

  return (
    <TeamConsole
      initialOrganizations={workspace.organizations}
      initialPendingInvites={workspace.pendingInvites}
      planTier={session.user.planTier}
      currentUserId={session.user.id}
    />
  );
}
