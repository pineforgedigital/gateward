import { requireOperatorApiSession } from "@/lib/operator/auth";
import { getOperatorUnlockStatus } from "@/lib/operator/step-up";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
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

  const url = new URL(request.url);
  const includePasskeyOptions = url.searchParams.get("passkey") === "1";

  const status = await getOperatorUnlockStatus(
    auth.session,
    includePasskeyOptions,
  );

  return jsonNoStore({ ok: true, ...status });
}
