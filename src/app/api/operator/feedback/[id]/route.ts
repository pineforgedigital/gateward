import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  operatorFeedbackUpdateSchema,
  updateOperatorBetaFeedback,
} from "@/lib/operator/feedback";
import { OperatorActionError } from "@/lib/operator/service";
import { operatorUuidSchema } from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function PATCH(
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

  const { id } = await context.params;
  if (!operatorUuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid feedback submission identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorFeedbackUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid feedback triage update payload.",
      },
      400,
    );
  }

  try {
    const item = await updateOperatorBetaFeedback({
      feedbackId: id,
      status: parsed.data.status,
      operatorNote: parsed.data.operator_note ?? null,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, item });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
