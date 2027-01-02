import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  listOperatorBetaFeedback,
  operatorFeedbackQuerySchema,
} from "@/lib/operator/feedback";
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

  const url = new URL(request.url);
  const parsed = operatorFeedbackQuerySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    category: url.searchParams.get("category") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid feedback filter parameters.",
      },
      400,
    );
  }

  const data = await listOperatorBetaFeedback(parsed.data);
  return jsonNoStore({ ok: true, ...data });
}
