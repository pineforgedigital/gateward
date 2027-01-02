import { requireOperatorApiSession } from "@/lib/operator/auth";
import { buildCsvDocument } from "@/lib/operator/csv";
import { listOperatorUsers } from "@/lib/operator/service";
import { operatorUsersQuerySchema } from "@/lib/operator/validation";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const EXPORT_BATCH_SIZE = 100;
const EXPORT_MAX_ROWS = 5000;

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
    limit: EXPORT_BATCH_SIZE,
    offset: 0,
  });

  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid user export parameters.",
      },
      400,
    );
  }

  const { exclude_operators, ...rest } = parsed.data;
  const collected = [];
  let offset = 0;

  while (collected.length < EXPORT_MAX_ROWS) {
    const page = await listOperatorUsers({
      ...rest,
      excludeOperators: exclude_operators,
      limit: EXPORT_BATCH_SIZE,
      offset,
    });
    if (page.users.length === 0) break;
    collected.push(...page.users);
    offset += page.users.length;
    if (offset >= page.total) break;
  }

  const headers = [
    "id",
    "email",
    "signed_up_during_beta",
    "feedback_count",
    "plan_tier",
    "effective_plan_tier",
    "plan_override_tier",
    "email_verified",
    "suspended",
    "totp_enabled",
    "active_transfers",
    "active_rooms",
    "active_storage_bytes",
    "created_at",
  ];

  const rows = collected.slice(0, EXPORT_MAX_ROWS).map((u) => [
    u.id,
    u.email,
    Boolean(u.signed_up_during_beta),
    u.feedback_count ?? 0,
    u.plan_tier,
    u.effective_plan_tier,
    u.plan_override_tier ?? "",
    Boolean(u.email_verified_at),
    Boolean(u.suspended_at),
    u.totp_enabled,
    u.active_transfer_count,
    u.active_room_count,
    u.active_storage_bytes,
    u.created_at,
  ]);

  const csv = buildCsvDocument(headers, rows);
  const dateStamp = new Date().toISOString().slice(0, 10);

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gateward-users-${dateStamp}.csv"`,
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
