import { requireOperatorApiSession } from "@/lib/operator/auth";
import { listOperatorResources } from "@/lib/operator/phase2-service";
import { operatorResourcesQuerySchema } from "@/lib/operator/validation";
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
  const parsed = operatorResourcesQuerySchema.safeParse({
    kind: url.searchParams.get("kind") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
    unpurged_only: url.searchParams.get("unpurged_only") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid query parameters." },
      400,
    );
  }

  const data = await listOperatorResources({
    kind: parsed.data.kind,
    status: parsed.data.status,
    q: parsed.data.q,
    unpurgedOnly: parsed.data.unpurged_only,
    limit: parsed.data.limit,
    offset: parsed.data.offset,
  });

  return jsonNoStore({ ok: true, ...data });
}
