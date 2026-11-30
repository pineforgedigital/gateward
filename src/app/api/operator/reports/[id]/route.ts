import { abuseUuidSchema, triageAbuseReportSchema } from "@/lib/abuse/validation";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { triageAbuseReport } from "@/lib/operator/service";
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
  if (!abuseUuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid report identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = triageAbuseReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid triage update payload.",
      },
      400,
    );
  }

  const updated = await triageAbuseReport({
    reportId: id,
    status: parsed.data.status,
    resolutionNote: parsed.data.resolution_note,
    operatorUserId: auth.session.user.id,
    ipHash: hashClientIp(request),
  });

  if (!updated) {
    return jsonNoStore({ error: "Abuse report not found." }, 404);
  }

  return jsonNoStore({ ok: true, report: updated });
}
