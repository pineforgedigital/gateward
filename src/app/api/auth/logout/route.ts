import { clearSessionCookie, revokeCurrentSession } from "@/lib/auth/session";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  await revokeCurrentSession();
  const response = jsonNoStore({ ok: true });
  clearSessionCookie(response);
  return response;
}
