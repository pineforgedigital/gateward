import { getCurrentSession } from "@/lib/auth/session";
import {
  resolveNotificationOrigin,
  sendOperatorUserNotificationEmail,
} from "@/lib/email/notifications";
import { renderOperatorPlanUpdatedEmail } from "@/lib/email/templates";
import {
  redeemAccessCodeForUser,
  redeemAccessCodeSchema,
} from "@/lib/operator/access-codes";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import { OperatorActionError } from "@/lib/operator/service";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { effective } = await getEffectiveSystemSettingsForRequest(request);
  if (!effective.accessCodesEnabled) {
    return jsonNoStore(
      {
        error: "Partner and trial access code redemption is currently paused.",
        code: "ACCESS_CODES_DISABLED",
      },
      503,
    );
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.redeemCode,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = redeemAccessCodeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid access code.",
      },
      400,
    );
  }

  try {
    const redemption = await redeemAccessCodeForUser({
      code: parsed.data.code,
      userId: session.user.id,
      ipHash: hashClientIp(request),
    });

    const origin = resolveNotificationOrigin(request);
    await sendOperatorUserNotificationEmail(
      renderOperatorPlanUpdatedEmail({
        to: redemption.user_email,
        effectivePlanTier: redemption.effective_plan_tier,
        overrideTier: redemption.granted_tier,
        expiresAt: redemption.expires_at,
        billingUrl: `${origin}/app/billing`,
      }),
    ).catch(() => null);

    return jsonNoStore({
      ok: true,
      redemption,
    });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
