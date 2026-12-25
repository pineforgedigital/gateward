import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getPoolMock: vi.fn(),
  checkDefaultStorageHealthMock: vi.fn(),
  dispatchPendingSentinelAlertsMock: vi.fn(),
  enqueueSentinelAlertMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  sendEmailMock: vi.fn(),
  sendWebhookMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
  getPool: mocks.getPoolMock,
  resolveDatabasePoolMax: () => 10,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: mocks.insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/storage/s3", () => ({
  checkDefaultStorageHealth: mocks.checkDefaultStorageHealthMock,
}));

vi.mock("@/lib/email/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/mailer")>();
  return {
    ...actual,
    getDirectEmailSent24hCount: () => 0,
    sendEmail: mocks.sendEmailMock,
  };
});

import {
  dispatchPendingSentinelAlerts,
  SENTINEL_WEBHOOK_MAX_RESPONSE_BYTES,
} from "@/lib/sentinel/alerts";
import { isSentinelExcludedActor } from "@/lib/sentinel/operator-blindness";
import { runSentinelSystemSelfTest } from "@/lib/sentinel/self-test";
import {
  DEFAULT_STORAGE_QUOTA_BYTES,
  deriveSentinelWatchdogSnapshot,
  runSentinelWatchdogs,
  type SentinelRawHealthSignals,
} from "@/lib/sentinel/watchdogs";

function makeHealthySignals(
  overrides: Partial<SentinelRawHealthSignals> = {},
): SentinelRawHealthSignals {
  return {
    emailConfigured: true,
    usingResendApi: true,
    isProduction: true,
    emailSent24h: 10,
    emailFailed24h: 0,
    emailDeadLetter24h: 0,
    emailDailyQuota: 100,
    storageHealthy: true,
    activeStorageBytes: 1024 * 1024,
    storageQuotaBytes: DEFAULT_STORAGE_QUOTA_BYTES,
    unpurgedExpiredOrBurned: 0,
    dbHealthy: true,
    dbLatencyMs: 8,
    poolTotal: 2,
    poolIdle: 2,
    poolWaiting: 0,
    poolMax: 10,
    jobsPending: 0,
    jobsFailed: 0,
    jobsDeadLetter: 0,
    jobsOverdue: 0,
    lastJobCompletedAt: new Date().toISOString(),
    webhookPending24h: 0,
    webhookFailed24h: 0,
    webhookDeadLetter24h: 0,
    billingEvents24h: 1,
    ...overrides,
  };
}

describe("Gateward Sentinel Full System Test Suite", () => {
  beforeEach(() => {
    mocks.queryMock.mockReset();
    mocks.withTransactionMock.mockReset();
    mocks.getPoolMock.mockReset();
    mocks.checkDefaultStorageHealthMock.mockReset();
    mocks.sendEmailMock.mockReset();
    mocks.insertGovernanceAuditEventMock.mockReset();

    mocks.getPoolMock.mockReturnValue({
      totalCount: 2,
      idleCount: 2,
      waitingCount: 0,
    });
    mocks.checkDefaultStorageHealthMock.mockResolvedValue(true);
    mocks.insertGovernanceAuditEventMock.mockResolvedValue({
      id: "gov-1",
      seq: 1,
      eventHash: "hash",
    });
    mocks.sendEmailMock.mockResolvedValue(undefined);
    expect(SENTINEL_WEBHOOK_MAX_RESPONSE_BYTES).toBeGreaterThan(0);
  });

  it("evaluates all 5 usage and operational watchdogs across healthy, warning (80%), degraded, and critical thresholds", () => {
    const healthy = deriveSentinelWatchdogSnapshot(makeHealthySignals());
    expect(healthy.overallStatus).toBe("healthy");
    expect(healthy.checks).toHaveLength(5);
    expect(healthy.checks.every((c) => c.status === "healthy")).toBe(true);

    // 80% email quota + 80% R2 storage quota + overdue worker + retrying webhook
    const warning = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({
        emailSent24h: 82,
        activeStorageBytes: Math.round(DEFAULT_STORAGE_QUOTA_BYTES * 0.85),
        poolTotal: 9,
        poolIdle: 1,
        jobsOverdue: 1,
        webhookFailed24h: 2,
      }),
    );
    expect(warning.overallStatus).toBe("warning");
    expect(warning.checks.every((c) => c.status === "warning")).toBe(true);

    // Dead letters & waiting pool push to degraded
    const degraded = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({
        emailSent24h: 97,
        unpurgedExpiredOrBurned: 120,
        poolWaiting: 2,
        jobsDeadLetter: 1,
        webhookDeadLetter24h: 1,
      }),
    );
    expect(degraded.overallStatus).toBe("degraded");
    expect(degraded.checks.every((c) => c.status === "degraded")).toBe(true);

    // Probe failures push to critical
    const critical = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({
        emailConfigured: false,
        storageHealthy: false,
        dbHealthy: false,
      }),
    );
    expect(critical.overallStatus).toBe("critical");
  });

  it("enqueues email + webhook warning alerts at 80% email & R2 usage, while suppressing email when email_quota degrades", async () => {
    // Pass 1: 82/100 emails sent (warning) AND 8.5 GiB R2 storage used (warning)
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }) // SELECT 1
      .mockResolvedValueOnce({
        rows: [
          {
            active_bytes: String(Math.round(DEFAULT_STORAGE_QUOTA_BYTES * 0.85)),
            unpurged_count: 5,
          },
        ],
      }) // transfers/rooms
      .mockResolvedValueOnce({
        rows: [
          {
            email_sent_24h: 82,
            email_failed_24h: 0,
            email_dead_letter_24h: 0,
            pending_count: 0,
            failed_count: 0,
            dead_letter_count: 0,
            overdue_count: 0,
            last_completed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ pending_24h: 0, failed_24h: 0, dead_letter_24h: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ events_24h: 0 }] });

    const enqueuedPass1: Array<{ dedupe: string; channel: string }> = [];
    mocks.withTransactionMock.mockImplementation(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const q = vi.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
          if (sql.includes("INSERT INTO sentinel_alert_outbox") && params) {
            enqueuedPass1.push({
              dedupe: String(params[0]),
              channel: String(params[1]),
            });
            return {
              rows: [
                {
                  id: `alert-${enqueuedPass1.length}`,
                  dedupe_key: String(params[0]),
                  channel: String(params[1]),
                  severity: String(params[2]),
                  rule_key: null,
                  containment_id: null,
                  status: "pending",
                  cooldown_until: new Date(),
                  attempts: 0,
                  max_attempts: 5,
                  next_attempt_at: new Date(),
                  sent_at: null,
                  last_error: null,
                  payload_json: {},
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          return { rows: [] };
        });
        return fn({ query: q });
      },
    );

    const warnRun = await runSentinelWatchdogs({
      NODE_ENV: "production",
      RESEND_API_KEY: "re_live_test",
      OPERATOR_EMAILS: "ops@gateward.dev",
      SENTINEL_ALERT_WEBHOOK_URL: "https://hooks.example.com/sentinel",
      SENTINEL_ALERT_WEBHOOK_SECRET: "whsec_test_sentinel_secret",
    });

    expect(warnRun.alertsEnqueued).toBe(6); // console + email + webhook for email_quota and storage_reaper
    expect(
      enqueuedPass1.some(
        (e) =>
          e.dedupe === "watchdog:email:email_quota:warning" &&
          e.channel === "email",
      ),
    ).toBe(true);
    expect(
      enqueuedPass1.some(
        (e) =>
          e.dedupe === "watchdog:email:storage_reaper:warning" &&
          e.channel === "email",
      ),
    ).toBe(true);

    // Pass 2: email_quota degrades (97/100) -> suppress email alerts, keep console + webhook
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            active_bytes: "1024",
            unpurged_count: 150,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            email_sent_24h: 97,
            email_failed_24h: 0,
            email_dead_letter_24h: 1,
            pending_count: 0,
            failed_count: 0,
            dead_letter_count: 0,
            overdue_count: 0,
            last_completed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ pending_24h: 0, failed_24h: 0, dead_letter_24h: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ events_24h: 0 }] });

    const enqueuedPass2: string[] = [];
    mocks.withTransactionMock.mockImplementation(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const q = vi.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
          if (sql.includes("INSERT INTO sentinel_alert_outbox") && params) {
            enqueuedPass2.push(String(params[1]));
            return {
              rows: [
                {
                  id: `alert2-${enqueuedPass2.length}`,
                  dedupe_key: String(params[0]),
                  channel: String(params[1]),
                  severity: String(params[2]),
                  rule_key: null,
                  containment_id: null,
                  status: "pending",
                  cooldown_until: new Date(),
                  attempts: 0,
                  max_attempts: 5,
                  next_attempt_at: new Date(),
                  sent_at: null,
                  last_error: null,
                  payload_json: {},
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          return { rows: [] };
        });
        return fn({ query: q });
      },
    );

    await runSentinelWatchdogs({
      NODE_ENV: "production",
      RESEND_API_KEY: "re_live_test",
      OPERATOR_EMAILS: "ops@gateward.dev",
      SENTINEL_ALERT_WEBHOOK_URL: "https://hooks.example.com/sentinel",
      SENTINEL_ALERT_WEBHOOK_SECRET: "whsec_test_sentinel_secret",
    });
    expect(enqueuedPass2).not.toContain("email");
    expect(enqueuedPass2).toEqual(["console", "webhook", "console", "webhook"]);
  });

  it("never contains verified operator identities (operator blindness check)", async () => {
    expect(
      await isSentinelExcludedActor(
        {
          userId: "op-1",
          email: "OPS@gateward.dev",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
        { OPERATOR_EMAILS: "ops@gateward.dev" },
      ),
    ).toBe(true);

    expect(
      await isSentinelExcludedActor(
        {
          userId: "user-1",
          email: "beta-tester@example.com",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
        { OPERATOR_EMAILS: "ops@gateward.dev" },
      ),
    ).toBe(false);
  });

  it("runs the 6-point Sentinel System Self-Test including real drill email delivery & stale worker detection", async () => {
    const freshSweep = new Date();
    // Self-test healthy + drill email sent
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }) // database_schema SELECT 1
      .mockResolvedValueOnce({
        rows: [
          {
            rules_tbl: "sentinel_rule_configs",
            outbox_tbl: "sentinel_alert_outbox",
            feedback_tbl: "beta_feedback_submissions",
            codes_tbl: "operator_access_codes",
          },
        ],
      }) // to_regclass
      .mockResolvedValueOnce({ rows: [{ active_bytes: "2048" }] }) // storage_probe active_bytes
      .mockResolvedValueOnce({
        rows: [{ last_reaper: freshSweep, last_sentinel: freshSweep }],
      }) // worker_heartbeat sweeps
      .mockResolvedValueOnce({
        rows: [{ pending_count: 0, dead_letter_count: 0 }],
      }) // worker_heartbeat queue
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }) // watchdogs SELECT 1
      .mockResolvedValueOnce({ rows: [{ active_bytes: "2048", unpurged_count: 0 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            email_sent_24h: 2,
            email_failed_24h: 0,
            email_dead_letter_24h: 0,
            pending_count: 0,
            failed_count: 0,
            dead_letter_count: 0,
            overdue_count: 0,
            last_completed_at: freshSweep,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ pending_24h: 0, failed_24h: 0, dead_letter_24h: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ events_24h: 0 }] })
      .mockResolvedValueOnce({
        rows: [{ off_count: 0, shadow_count: 6, enforce_count: 2 }],
      }) // rules count
      .mockResolvedValueOnce({ rows: [] }); // markSentinelAlertResult update

    const drillAlertRow = {
      id: "drill-alert-1",
      dedupe_key: "self_test:email:1234",
      channel: "email",
      severity: "info",
      rule_key: null,
      containment_id: null,
      status: "pending",
      cooldown_until: new Date(),
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(),
      sent_at: null,
      last_error: null,
      payload_json: { summary: "[DRILL #1234] Sentinel alert outbox verification passed" },
      created_at: new Date(),
      updated_at: new Date(),
    };

    mocks.withTransactionMock.mockImplementation(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const q = vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("INSERT INTO sentinel_alert_outbox")) {
            return { rows: [drillAlertRow] };
          }
          if (sql.includes("FROM sentinel_alert_outbox") && sql.includes("FOR UPDATE")) {
            return { rows: [drillAlertRow] };
          }
          return { rows: [] };
        });
        return fn({ query: q });
      },
    );

    const report = await runSentinelSystemSelfTest({
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      operatorEmail: "ops@gateward.dev",
      ipHash: "iphash",
      sendDrillAlert: true,
      env: {
        NODE_ENV: "production",
        OPERATOR_EMAILS: "ops@gateward.dev",
        RESEND_API_KEY: "re_test_key",
        RECEIPT_SIGNING_PRIVATE_KEY: "ed25519-key",
        BILLING_OPEN_BETA_MODE: "true",
      },
    });

    expect(report.overall_status).toBe("pass");
    expect(report.drill_alert_sent).toBe(true);
    expect(report.checks).toHaveLength(6);
    expect(report.checks.every((c) => c.status === "pass")).toBe(true);
    expect(mocks.sendEmailMock).toHaveBeenCalledTimes(1);
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledTimes(1);
  });

  it("verifies outbox alert dispatch delivers Crisp Light email without throwing when tested directly", async () => {
    const emailAlertRow = {
      id: "alert-email-1",
      dedupe_key: "watchdog:email:storage_reaper:warning",
      channel: "email",
      severity: "medium",
      rule_key: null,
      containment_id: null,
      status: "pending",
      cooldown_until: new Date(),
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(),
      sent_at: null,
      last_error: null,
      payload_json: {
        summary: "[Storage (R2/BYOS) & Reaper] Storage footprint at 85% of configured quota.",
      },
      created_at: new Date(),
      updated_at: new Date(),
    };

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const q = vi.fn().mockResolvedValueOnce({ rows: [emailAlertRow] });
        return fn({ query: q });
      },
    );
    mocks.queryMock.mockResolvedValueOnce({ rows: [] });

    const sentEmails: string[] = [];
    const dispatch = await dispatchPendingSentinelAlerts({
      env: {
        NODE_ENV: "production",
        OPERATOR_EMAILS: "ops@gateward.dev",
        RESEND_API_KEY: "re_test_key",
      },
      sendEmailFn: async (msg) => {
        sentEmails.push(`${msg.to}|${msg.subject}`);
      },
    });

    expect(dispatch.sent).toBe(1);
    expect(dispatch.failed).toBe(0);
    expect(sentEmails[0]).toContain("ops@gateward.dev");
  });
});
