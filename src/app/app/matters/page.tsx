import { MattersConsole } from "@/components/matters/MattersConsole";
import { getCurrentSession } from "@/lib/auth/session";
import {
  listAccessibleMattersForUser,
  listAccessibleTemplatesForUser,
  loadActiveOrgOptionsWithRecipients,
} from "@/lib/matters/server";

export const dynamic = "force-dynamic";

export default async function MattersPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const [matters, templates, organizations] = await Promise.all([
    listAccessibleMattersForUser(session.user.id),
    listAccessibleTemplatesForUser(session.user.id),
    loadActiveOrgOptionsWithRecipients(session.user.id),
  ]);

  return (
    <MattersConsole
      userId={session.user.id}
      initialMatters={matters}
      initialTemplates={templates}
      organizations={organizations}
      planTier={session.user.planTier}
    />
  );
}
