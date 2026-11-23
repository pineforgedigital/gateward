import { getCurrentSession } from "@/lib/auth/session";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ authenticated: false }, 401);
  }

  return jsonNoStore({
    authenticated: true,
    user: session.user,
  });
}
