import { describe, expect, it } from "vitest";
import { formatPrometheusMetrics } from "@/lib/observability/metrics";

describe("Zero-PII Prometheus metrics formatter", () => {
  it("formats labeled operational gauges in Prometheus 0.0.4 exposition text", () => {
    const text = formatPrometheusMetrics({
      transfersByStatus: { active: 4, burned: 9 },
      backgroundJobsByStatus: { pending: 2, completed: 10, dead_letter: 1 },
      webhookDeliveriesByStatus: { delivered: 7, failed: 1 },
      customDomainsByStatus: { verified: 3 },
      organizationsTotal: 5,
      processUptimeSeconds: 420,
      sentinelTelemetryDroppedTotal: 4,
    });

    expect(text).toContain("# HELP gateward_transfers_total");
    expect(text).toContain("# TYPE gateward_transfers_total gauge");
    expect(text).toContain('gateward_transfers_total{status="active"} 4');
    expect(text).toContain('gateward_transfers_total{status="expired"} 0');
    expect(text).toContain('gateward_background_jobs_total{status="dead_letter"} 1');
    expect(text).toContain('gateward_webhook_deliveries_total{status="delivered"} 7');
    expect(text).toContain('gateward_custom_domains_total{status="verified"} 3');
    expect(text).toContain("gateward_organizations_total 5");
    expect(text).toContain("gateward_process_uptime_seconds 420");
    expect(text).toContain("gateward_sentinel_telemetry_dropped_total 4");
  });
});
