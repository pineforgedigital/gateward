import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { resolveNotificationOrigin } from "@/lib/email/notifications";
import { renderOperatorTotpResetEmail } from "@/lib/email/templates";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  OperatorActionError,
  resetOperatorUserTotpMfa,
} from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import {
  operatorSuspendUserSchema,
  operatorUuidSchema,
} from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

function isEmailDeliverySuccess(result: unknown): boolean {
  if (typeof result === "boolean") return result;
  if (result && typeof result === "object") {
    const record = result as {
      ok?: unknown;
      sent?: unknown;
      delivered?: unknown;
      queued?: unknown;
      status?: unknown;
    };
    if (typeof record.ok === "boolean") return record.ok;
    if (typeof record.sent === "boolean") return record.sent;
    if (typeof record.delivered === "boolean") return record.delivered;
    if (typeof record.queued === "boolean") return record.queued;
    if (typeof record.status === "string") {
      return (
        record.status === "sent" ||
        record.status === "delivered" ||
        record.status === "queued" ||
        record.status === "ok"
      );
    }
  }
  return false;
}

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

  const parsed = operatorSuspendUserSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Provide a brief audit reason (3–300 chars) for resetting MFA.",
      },
      400,
    );
  }

  try {
    const result = await resetOperatorUserTotpMfa({
      targetUserId: id,
      reason: parsed.data.reason,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });

    let emailNotified = false;
    if (result.verifiedEmail) {
      const origin = resolveNotificationOrigin(request);
      const emailPayload = renderOperatorTotpResetEmail({
        to: result.verifiedEmail,
        settingsUrl: `${origin}/app/settings?tab=passkeys`,
      });
      const deliveryResult = await sendEmailWithRetryFallback(emailPayload);
      emailNotified = isEmailDeliverySuccess(deliveryResult);
    }

    return jsonNoStore({
      ok: true,
      user_id: result.id,
      revoked_sessions: result.revokedSessions,
      revoked_api_keys: result.revokedApiKeys,
      email_notified: emailNotified,
    });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}