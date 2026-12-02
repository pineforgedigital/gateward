import { requireOperatorApiSession } from "@/lib/operator/auth";
import { lockOperatorConsole } from "@/lib/operator/step-up";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(
    request,
    process.env,
    undefined,
    { requireUnlock: false },
  );
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const result = await lockOperatorConsole({
    session: auth.session,
    ipHash: hashClientIp(request),
  });

  return jsonNoStore({ ok: true, ...result });
}
