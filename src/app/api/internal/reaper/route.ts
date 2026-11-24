import { runReaperSweep } from "@/lib/jobs/handlers";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

  const summary = await runReaperSweep();
  return jsonNoStore(summary);
}
