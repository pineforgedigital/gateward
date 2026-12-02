import { exportOperatorAuditEvents } from "@/lib/operator/audit-tools";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { operatorAuditExportQuerySchema } from "@/lib/operator/validation";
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

  const url = new URL(request.url);
  const parsed = operatorAuditExportQuerySchema.safeParse({
    format: url.searchParams.get("format") ?? undefined,
    event_type: url.searchParams.get("event_type") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid export parameters." },
      400,
    );
  }

  const exported = await exportOperatorAuditEvents({
    format: parsed.data.format,
    eventType: parsed.data.event_type,
    limit: parsed.data.limit,
    operatorUserId: auth.session.user.id,
    ipHash: hashClientIp(request),
  });

  return new Response(exported.body, {
    status: 200,
    headers: {
      "Content-Type": exported.contentType,
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
