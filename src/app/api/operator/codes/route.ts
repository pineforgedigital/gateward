import {
  createAccessCodeSchema,
  createOperatorAccessCode,
  listOperatorAccessCodes,
} from "@/lib/operator/access-codes";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { OperatorActionError } from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const data = await listOperatorAccessCodes();
  return jsonNoStore({ ok: true, ...data });
}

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

  const parsed = createAccessCodeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid access code payload.",
      },
      400,
    );
  }

  try {
    const code = await createOperatorAccessCode({
      code: parsed.data.code,
      label: parsed.data.label,
      planTier: parsed.data.plan_tier,
      durationDays: parsed.data.duration_days,
      maxRedemptions: parsed.data.max_redemptions,
      expiresAt: parsed.data.expires_at ?? null,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, code }, 201);
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
