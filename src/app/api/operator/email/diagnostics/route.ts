import { runOperatorEmailDiagnosticCheck } from "@/lib/operator/announcements";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const diagnostic = await runOperatorEmailDiagnosticCheck(
    auth.session.user.email,
  );
  return jsonNoStore({ ok: true, ...diagnostic });
}
