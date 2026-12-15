import { revokeOperatorAccessCode } from "@/lib/operator/access-codes";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { OperatorActionError } from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { operatorUuidSchema } from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const stepUp = requireOperatorStepUp(auth.session);
  if (!stepUp.ok) return stepUp.response;

  const { id } = await context.params;
  if (!operatorUuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid access code identifier." }, 400);
  }

  try {
    const code = await revokeOperatorAccessCode({
      codeId: id,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, code });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
