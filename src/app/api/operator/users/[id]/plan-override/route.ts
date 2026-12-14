import {
  resolveNotificationOrigin,
  sendOperatorUserNotificationEmail,
} from "@/lib/email/notifications";
import { renderOperatorPlanUpdatedEmail } from "@/lib/email/templates";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  OperatorActionError,
  setOperatorUserPlanOverride,
} from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import {
  operatorPlanOverrideSchema,
  operatorUuidSchema,
} from "@/lib/operator/validation";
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
    return jsonNoStore({ error: "Invalid user identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorPlanOverrideSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid plan override payload.",
      },
      400,
    );
  }

  try {
    const user = await setOperatorUserPlanOverride({
      targetUserId: id,
      tier: parsed.data.tier,
      expiresAt: parsed.data.expires_at ?? null,
      note: parsed.data.note ?? null,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    const origin = resolveNotificationOrigin(request);
    const emailResult = await sendOperatorUserNotificationEmail(
      renderOperatorPlanUpdatedEmail({
        to: user.email,
        effectivePlanTier: user.effective_plan_tier,
        overrideTier: user.plan_override_tier,
        expiresAt: user.plan_override_expires_at,
        billingUrl: `${origin}/app/billing`,
      }),
    );
    return jsonNoStore({
      ok: true,
      user,
      email_notified: emailResult.delivered,
      email_queued: emailResult.queuedForRetry,
      email_error: emailResult.error,
    });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
