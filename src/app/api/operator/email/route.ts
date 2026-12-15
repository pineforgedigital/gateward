import {
  getOperatorEmailBroadcastOverview,
  sendOperatorEmailBroadcast,
} from "@/lib/operator/announcements";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { OperatorActionError } from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { operatorEmailBroadcastSchema } from "@/lib/operator/validation";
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

  const overview = await getOperatorEmailBroadcastOverview();
  return jsonNoStore({ ok: true, overview });
}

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

  const parsed = operatorEmailBroadcastSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid email broadcast payload.",
      },
      400,
    );
  }

  if (!parsed.data.test_only) {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  try {
    const result = await sendOperatorEmailBroadcast({
      input: parsed.data,
      operatorUserId: auth.session.user.id,
      operatorEmail: auth.session.user.email,
      ipHash: hashClientIp(request),
    });
    const overview = await getOperatorEmailBroadcastOverview();
    return jsonNoStore({
      ok: true,
      test_only: parsed.data.test_only,
      result,
      overview,
    });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
