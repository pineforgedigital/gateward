import { requireOperatorApiSession } from "@/lib/operator/auth";
import { revokeAllNonOperatorSessionsAction } from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { operatorRevokeAllSessionsSchema } from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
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

  const stepUp = requireOperatorStepUp(auth.session);
  if (!stepUp.ok) return stepUp.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorRevokeAllSessionsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid session revocation payload.",
      },
      400,
    );
  }

  const result = await revokeAllNonOperatorSessionsAction({
    reason: parsed.data.reason,
    operatorUserId: auth.session.user.id,
    ipHash: hashClientIp(request),
  });

  return jsonNoStore({
    ok: true,
    revoked_count: result.revoked_count,
  });
}
