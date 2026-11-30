import { abuseReportStatusSchema } from "@/lib/abuse/validation";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { listAbuseReports } from "@/lib/operator/service";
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
  const rawStatus = url.searchParams.get("status")?.trim() ?? "open";
  const statusFilter =
    rawStatus === "all"
      ? ("all" as const)
      : abuseReportStatusSchema.safeParse(rawStatus).success
        ? (rawStatus as "open" | "dismissed" | "actioned")
        : null;

  if (!statusFilter) {
    return jsonNoStore({ error: "Invalid report status filter." }, 400);
  }

  const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(100, Math.max(1, rawLimit))
    : 50;

  const reports = await listAbuseReports({ status: statusFilter, limit });
  return jsonNoStore({ ok: true, reports });
}
