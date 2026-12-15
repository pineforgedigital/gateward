import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  runSentinelSystemSelfTest,
  sentinelSelfTestBodySchema,
} from "@/lib/sentinel/self-test";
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

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      rawBody = JSON.parse(text);
    }
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = sentinelSelfTestBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid self-test parameters.",
      },
      400,
    );
  }

  const report = await runSentinelSystemSelfTest({
    operatorUserId: auth.session.user.id,
    operatorEmail: auth.session.user.email,
    ipHash: hashClientIp(request),
    sendDrillAlert: parsed.data.send_drill_alert,
  });

  return jsonNoStore({ ok: true, report });
}
