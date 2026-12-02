import { requireOperatorApiSession } from "@/lib/operator/auth";
import { listOperatorUsers } from "@/lib/operator/service";
import { operatorUsersQuerySchema } from "@/lib/operator/validation";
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
  const parsed = operatorUsersQuerySchema.safeParse({
    q: url.searchParams.get("q") ?? undefined,
    plan: url.searchParams.get("plan") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid user query parameters.",
      },
      400,
    );
  }

  const result = await listOperatorUsers(parsed.data);
  return jsonNoStore({ ok: true, ...result });
}
