import { submitAbuseReportSchema } from "@/lib/abuse/validation";
import { query } from "@/lib/db";
import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const ipHash = hashClientIp(request);
  const isVerifiedOperator = await isRequestFromVerifiedOperator(request);
  if ((await isIpHashBlocked(ipHash)) && !isVerifiedOperator) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
  }

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.abuseReport);
  if (limited) return limited;

  const powFailure = await enforcePow(request, "abuse_report");
  if (powFailure) return powFailure;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = submitAbuseReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid abuse report payload.",
      },
      400,
    );
  }

  // Strict Zero-Oracle: never query transfers, dropboxes, or exchange_rooms here.
  // Any syntactically valid UUID + category is accepted uniformly.
  const inserted = await query<{ id: string }>(
    `INSERT INTO abuse_reports (
       target_kind,
       target_id,
       category,
       reason,
       reporter_ip_hash
     )
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      parsed.data.target_kind,
      parsed.data.target_id,
      parsed.data.category,
      parsed.data.reason,
      ipHash,
    ],
  );

  if (!isVerifiedOperator) {
    void emitSentinelSignal({
      signalType: "abuse.report_submitted",
      severity: "medium",
      routeKey: "POST /api/abuse/report",
      statusCode: 202,
      ruleKey: "abuse.report_cluster",
      ipHash,
      targetType: "resource",
      targetId: parsed.data.target_id,
      metadata: {
        target_kind: parsed.data.target_kind,
        category: parsed.data.category,
      },
    }).catch(() => undefined);
  }

  return jsonNoStore(
    {
      ok: true,
      reference_id: inserted.rows[0]?.id ?? null,
    },
    202,
  );
}
