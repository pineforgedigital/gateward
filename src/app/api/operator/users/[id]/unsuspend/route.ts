import {
  resolveNotificationOrigin,
  sendOperatorUserNotificationEmail,
} from "@/lib/email/notifications";
import { renderOperatorAccountRestoredEmail } from "@/lib/email/templates";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  OperatorActionError,
  unsuspendOperatorUser,
} from "@/lib/operator/service";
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

  const { id } = await context.params;
  if (!operatorUuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid user identifier." }, 400);
  }

  try {
    const user = await unsuspendOperatorUser({
      targetUserId: id,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    const origin = resolveNotificationOrigin(request);
    const emailResult = await sendOperatorUserNotificationEmail(
      renderOperatorAccountRestoredEmail({
        to: user.email,
        loginUrl: `${origin}/login`,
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
