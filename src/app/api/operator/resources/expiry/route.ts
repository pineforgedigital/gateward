import { requireOperatorApiSession } from "@/lib/operator/auth";
import { updateOperatorResourceExpiry } from "@/lib/operator/phase2-service";
import { OperatorActionError } from "@/lib/operator/service";
import { operatorResourceExpirySchema } from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorResourceExpirySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid expiry update payload.",
      },
      400,
    );
  }

  try {
    const resource = await updateOperatorResourceExpiry({
      targetKind: parsed.data.target_kind,
      targetId: parsed.data.target_id,
      action: parsed.data.action,
      extendHours: parsed.data.extend_hours,
      reason: parsed.data.reason,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, resource });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
