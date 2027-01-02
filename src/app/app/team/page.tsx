import { TeamConsole } from "@/components/team/TeamConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { getEffectiveSystemSettingsForSession } from "@/lib/operator/sandbox";
import { loadUserOrganizationsWorkspace } from "@/lib/orgs/queries";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const [workspace, { settings }] = await Promise.all([
    loadUserOrganizationsWorkspace(session.user.id),
    getEffectiveSystemSettingsForSession(session),
  ]);

  return (
    <TeamConsole
      initialOrganizations={workspace.organizations}
      initialPendingInvites={workspace.pendingInvites}
      planTier={session.user.planTier}
      currentUserId={session.user.id}
      showPublicPricing={settings.showPublicPricing}
    />
  );
}
