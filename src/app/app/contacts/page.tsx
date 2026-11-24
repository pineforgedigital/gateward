import { ContactsConsole } from "@/components/contacts/ContactsConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { loadUserContactsWorkspace } from "@/lib/contacts/queries";

export const dynamic = "force-dynamic";

export default async function ContactsPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const workspace = await loadUserContactsWorkspace(session.user.id);

  return (
    <ContactsConsole
      initialWorkspace={workspace}
      planTier={session.user.planTier}
    />
  );
}
