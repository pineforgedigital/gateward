import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  listOperatorUsers,
  listPinnedOperatorAccounts,
} from "@/lib/operator/service";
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
    tag: url.searchParams.get("tag") ?? undefined,
    sort: url.searchParams.get("sort") ?? undefined,
    exclude_operators: url.searchParams.get("exclude_operators") ?? undefined,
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

  const { exclude_operators, ...rest } = parsed.data;
  const [result, operators] = await Promise.all([
    listOperatorUsers({
      ...rest,
      excludeOperators: exclude_operators,
    }),
    exclude_operators ? listPinnedOperatorAccounts() : Promise.resolve(undefined),
  ]);
  return jsonNoStore({
    ok: true,
    ...result,
    ...(operators !== undefined ? { operators } : {}),
  });
}
