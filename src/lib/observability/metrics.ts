export interface GatewardMetricsSnapshot {
  readonly transfersByStatus: Readonly<Record<string, number>>;
  readonly backgroundJobsByStatus: Readonly<Record<string, number>>;
  readonly webhookDeliveriesByStatus: Readonly<Record<string, number>>;
  readonly customDomainsByStatus: Readonly<Record<string, number>>;
  readonly organizationsTotal: number;
  readonly processUptimeSeconds: number;
  readonly sentinelTelemetryDroppedTotal?: number;
}

const TRANSFER_STATUSES = ["pending", "active", "expired", "burned"] as const;
const JOB_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
  "dead_letter",
] as const;
const WEBHOOK_STATUSES = [
  "pending",
  "delivered",
  "failed",
  "dead_letter",
] as const;
const DOMAIN_STATUSES = ["pending", "verified"] as const;

function escapePrometheusLabelValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function appendLabeledGauge(
  lines: string[],
  metricName: string,
  help: string,
  labelName: string,
  statuses: readonly string[],
  counts: Readonly<Record<string, number>>,
) {
  lines.push(`# HELP ${metricName} ${help}`);
  lines.push(`# TYPE ${metricName} gauge`);
  for (const status of statuses) {
    const val = counts[status] ?? 0;
    lines.push(
      `${metricName}{${labelName}="${escapePrometheusLabelValue(status)}"} ${Number.isFinite(val) ? val : 0}`,
    );
  }
}

/**
 * Formats operational aggregate metrics into Prometheus exposition format (`0.0.4`).
 * Contains zero PII, zero filenames, and zero secrets.
 */
export function formatPrometheusMetrics(snapshot: GatewardMetricsSnapshot): string {
  const lines: string[] = [];

  appendLabeledGauge(
    lines,
    "gateward_transfers_total",
    "Total transfers grouped by lifecycle status.",
    "status",
    TRANSFER_STATUSES,
    snapshot.transfersByStatus,
  );

  appendLabeledGauge(
    lines,
    "gateward_background_jobs_total",
    "Total Postgres background_jobs rows grouped by status.",
    "status",
    JOB_STATUSES,
    snapshot.backgroundJobsByStatus,
  );

  appendLabeledGauge(
    lines,
    "gateward_webhook_deliveries_total",
    "Total webhook deliveries grouped by status.",
    "status",
    WEBHOOK_STATUSES,
    snapshot.webhookDeliveriesByStatus,
  );

  appendLabeledGauge(
    lines,
    "gateward_custom_domains_total",
    "Total registered organization custom domains grouped by verification status.",
    "status",
    DOMAIN_STATUSES,
    snapshot.customDomainsByStatus,
  );

  lines.push("# HELP gateward_organizations_total Total active Gateward organizations.");
  lines.push("# TYPE gateward_organizations_total gauge");
  lines.push(`gateward_organizations_total ${snapshot.organizationsTotal}`);

  lines.push("# HELP gateward_process_uptime_seconds Node.js process uptime in seconds.");
  lines.push("# TYPE gateward_process_uptime_seconds gauge");
  lines.push(`gateward_process_uptime_seconds ${snapshot.processUptimeSeconds}`);

  lines.push(
    "# HELP gateward_sentinel_telemetry_dropped_total Total Sentinel telemetry signals shed due to concurrency backpressure.",
  );
  lines.push("# TYPE gateward_sentinel_telemetry_dropped_total counter");
  lines.push(
    `gateward_sentinel_telemetry_dropped_total ${Math.max(0, Math.floor(snapshot.sentinelTelemetryDroppedTotal ?? 0))}`,
  );

  return `${lines.join("\n")}\n`;
}
