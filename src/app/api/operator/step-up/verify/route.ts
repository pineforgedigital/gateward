import { requireOperatorApiSession } from "@/lib/operator/auth";
import { OperatorActionError } from "@/lib/operator/service";
import { verifyOperatorStepUp } from "@/lib/operator/step-up";
import { operatorStepUpVerifySchema } from "@/lib/operator/validation";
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

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorStepUpVerifySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid step-up verification payload.",
      },
      400,
    );
  }

  try {
    const result = await verifyOperatorStepUp({
      session: auth.session,
      input: parsed.data,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, ...result });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore(
        { error: err.message, ...(err.code ? { code: err.code } : {}) },
        err.status,
      );
    }
    throw err;
  }
}
