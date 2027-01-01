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

  const MAX_ABUSE_BODY_BYTES = 16_384;
  let rawBody: unknown;
  try {
    const rawText = await request.text();
    if (rawText.length > MAX_ABUSE_BODY_BYTES) {
      return jsonNoStore({ error: "Request body is too large." }, 413);
    }
    rawBody = JSON.parse(rawText);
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

  const insertedId = inserted.rows[0]?.id ?? null;

  if (!isVerifiedOperator) {
    const priorReporterRes = await query<{ exists: number }>(
      `SELECT 1 AS exists
       FROM abuse_reports
       WHERE target_id = $1
         AND reporter_ip_hash = $2
         AND ($3::uuid IS NULL OR id <> $3::uuid)
         AND created_at >= NOW() - INTERVAL '60 minutes'
       LIMIT 1`,
      [parsed.data.target_id, ipHash, insertedId],
    );

    // Deduplicate cluster telemetry by distinct reporter_ip_hash per target_id within 60 minutes
    // so a small number of repeat IPs cannot weaponize abuse.report_cluster auto-pause.
    if (priorReporterRes.rows.length === 0) {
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
  }

  return jsonNoStore(
    {
      ok: true,
      reference_id: insertedId,
    },
    202,
  );
}
