import { getCurrentSession } from "@/lib/auth/session";
import { loadUserContactsWorkspace } from "@/lib/contacts/queries";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const workspace = await loadUserContactsWorkspace(session.user.id);
  return jsonNoStore(workspace);
}
