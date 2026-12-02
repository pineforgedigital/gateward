import { requireOperatorApiSession } from "@/lib/operator/auth";
import { listOperatorOrgs } from "@/lib/operator/phase2-service";
import { operatorOrgsQuerySchema } from "@/lib/operator/validation";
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
  const parsed = operatorOrgsQuerySchema.safeParse({
    q: url.searchParams.get("q") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid query parameters." },
      400,
    );
  }

  const data = await listOperatorOrgs({
    q: parsed.data.q,
    limit: parsed.data.limit,
    offset: parsed.data.offset,
  });

  return jsonNoStore({ ok: true, ...data });
}
