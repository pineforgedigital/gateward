import { query } from "@/lib/db";
import { formatPrometheusMetrics } from "@/lib/observability/metrics";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { getSentinelRuntimeStats } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface StatusCountRow {
  status: string;
  count: number;
}

function rowsToRecord(rows: readonly StatusCountRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    out[r.status] = r.count;
  }
  return out;
}

export async function GET(request: Request): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

  const [txRes, jobsRes, webhooksRes, domainsRes, orgsRes] = await Promise.all([
    query<StatusCountRow>(
      `SELECT status, COUNT(*)::int AS count FROM transfers GROUP BY status`,
    ),
    query<StatusCountRow>(
      `SELECT status, COUNT(*)::int AS count FROM background_jobs GROUP BY status`,
    ),
    query<StatusCountRow>(
      `SELECT status, COUNT(*)::int AS count FROM webhook_deliveries GROUP BY status`,
    ),
    query<StatusCountRow>(
      `SELECT status, COUNT(*)::int AS count FROM org_custom_domains GROUP BY status`,
    ),
    query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM organizations`,
    ),
  ]);

  const body = formatPrometheusMetrics({
    transfersByStatus: rowsToRecord(txRes.rows),
    backgroundJobsByStatus: rowsToRecord(jobsRes.rows),
    webhookDeliveriesByStatus: rowsToRecord(webhooksRes.rows),
    customDomainsByStatus: rowsToRecord(domainsRes.rows),
    organizationsTotal: orgsRes.rows[0]?.count ?? 0,
    processUptimeSeconds: Math.floor(process.uptime()),
    sentinelTelemetryDroppedTotal:
      getSentinelRuntimeStats().droppedTelemetryWrites,
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}
