import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

import {
  invalidateSentinelOperatorCache,
  isSentinelExcludedActor,
} from "@/lib/sentinel/operator-blindness";
import {
  createTimeBoxedContainment,
  enqueueSentinelAlert,
  getActiveContainmentsForTarget,
  liftSentinelContainment,
  recordSentinelTelemetry,
  upsertSentinelBaseline,
} from "@/lib/sentinel/repository";
import {
  computeBucketStart,
  DEFAULT_SENTINEL_RULES,
  maskSentinelAlertPayload,
  sanitizeSentinelMetadata,
} from "@/lib/sentinel/types";

const OP_USER_ID = "11111111-1111-4111-8111-111111111111";
const NORMAL_USER_ID = "22222222-2222-4222-8222-222222222222";

describe("Gateward Sentinel Data Foundation (Batch C)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateSentinelOperatorCache();
  });

  it("keeps 0037_sentinel_data_foundation.sql synced with schema.sql, idempotent, shadow-default, and window-aligned", () => {
    const rootDir = process.cwd();
    const migrationSql = fs.readFileSync(
      path.join(rootDir, "migrations", "0037_sentinel_data_foundation.sql"),
      "utf8",
    );
    const schemaSql = fs.readFileSync(
      path.join(rootDir, "src", "lib", "db", "schema.sql"),
      "utf8",
    );

    const tables = [
      "sentinel_rule_configs",
      "sentinel_telemetry_events",
      "sentinel_telemetry_buckets",
      "sentinel_baselines",
      "sentinel_containments",
      "sentinel_alert_outbox",
    ];

    for (const table of tables) {
      expect(migrationSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
      expect(schemaSql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }

    expect(migrationSql).toContain("ON CONFLICT (rule_key) DO NOTHING");
    expect(schemaSql).toContain("ON CONFLICT (rule_key) DO NOTHING");

    // Window alignment across rule configs, buckets, and baselines
    const windowCheckOccurrences =
      migrationSql.match(/window_minutes IN \(5, 15, 30, 60, 1440\)/g) ?? [];
    expect(windowCheckOccurrences.length).toBe(3);
    expect(schemaSql).toContain("window_minutes IN (5, 15, 30, 60, 1440)");

    // Database-level 24h time-box + reversible-only action constraint
    expect(migrationSql).toContain(
      "expires_at > starts_at AND expires_at <= starts_at + INTERVAL '24 hours'",
    );
    expect(schemaSql).toContain(
      "expires_at > starts_at AND expires_at <= starts_at + INTERVAL '24 hours'",
    );

    // All seeded default rules start safely in shadow mode
    for (const rule of DEFAULT_SENTINEL_RULES) {
      expect(rule.mode).toBe("shadow");
      expect(migrationSql).toContain(`'${rule.ruleKey}'`);
      expect(schemaSql).toContain(`'${rule.ruleKey}'`);
    }

    const migration0039 = fs.readFileSync(
      path.join(rootDir, "migrations", "0039_sentinel_hardening_indexes.sql"),
      "utf8",
    );
    expect(migration0039).toContain("idx_sentinel_containments_active_unique");
    expect(schemaSql).toContain("idx_sentinel_containments_active_unique");
    expect(schemaSql).toContain("'resource'");
  });

  it("sanitizes telemetry metadata and masks alert payloads against zero-knowledge leaks", () => {
    const cleaned = sanitizeSentinelMetadata({
      route: "POST /api/transfers/init",
      attempt_count: 7,
      blocked: false,
      filename: "confidential-tax-return.pdf",
      password: "SuperSecretPassword!",
      email: "client@example.com",
      raw_ip: "203.0.113.10",
      ip: "203.0.113.10",
      ip_address: "203.0.113.10",
      ip_hash_prefix: "abcdef123456",
      secretKey: "abc123",
      link_note: "should drop note keys",
      nested: { should_drop: true },
      referrer_hint: "Seen at https://gateward.dev/d/123#secretMtkKey1234567890",
    });

    expect(cleaned).toEqual({
      route: "POST /api/transfers/init",
      attempt_count: 7,
      blocked: false,
      ip_hash_prefix: "abcdef123456",
      referrer_hint: "Seen at https://gateward.dev/d/123#[fragment-redacted]",
    });
    expect(Object.keys(cleaned)).not.toContain("filename");
    expect(Object.keys(cleaned)).not.toContain("password");
    expect(Object.keys(cleaned)).not.toContain("email");
    expect(Object.keys(cleaned)).not.toContain("raw_ip");
    expect(Object.keys(cleaned)).not.toContain("ip");
    expect(Object.keys(cleaned)).not.toContain("ip_address");
    expect(Object.keys(cleaned)).not.toContain("secretKey");
    expect(Object.keys(cleaned)).not.toContain("link_note");
    expect(Object.keys(cleaned)).not.toContain("nested");

    const masked = maskSentinelAlertPayload({
      summary: "Threshold crossed for credential stuffing",
      ruleKey: "auth.credential_stuffing",
      targetType: "ip_hash",
      targetId: "abcdef0123456789abcdef0123456789",
      ipHash: "9876543210fedcba9876543210fedcba",
      riskScore: 42.6,
      eventCount: 15,
      containmentAction: "pow_step_up",
      extra: { email: "leak@example.com", region_count: 2 },
    });

    expect(masked).toEqual({
      region_count: 2,
      summary: "Threshold crossed for credential stuffing",
      rule_key: "auth.credential_stuffing",
      target_type: "ip_hash",
      target_prefix: "abcdef012345",
      ip_hash_prefix: "9876543210fe",
      risk_score: 43,
      event_count: 15,
      containment_action: "pow_step_up",
    });
  });

  it("aligns UTC bucket timestamps cleanly for 5m, 15m, 30m, 60m, and 1440m windows", () => {
    const sample = new Date("2026-12-05T14:43:29.500Z");
    expect(computeBucketStart(sample, 5).toISOString()).toBe(
      "2026-12-05T14:40:00.000Z",
    );
    expect(computeBucketStart(sample, 15).toISOString()).toBe(
      "2026-12-05T14:30:00.000Z",
    );
    expect(computeBucketStart(sample, 30).toISOString()).toBe(
      "2026-12-05T14:30:00.000Z",
    );
    expect(computeBucketStart(sample, 60).toISOString()).toBe(
      "2026-12-05T14:00:00.000Z",
    );
    expect(computeBucketStart(sample, 1440).toISOString()).toBe(
      "2026-12-05T00:00:00.000Z",
    );
  });

  it("enforces Complete Operator Blindness across telemetry, baselines, and containments", async () => {
    const env = { OPERATOR_EMAILS: "ops@gateward.dev" };

    // Verified operator by context -> excluded without DB calls
    expect(
      await isSentinelExcludedActor(
        {
          userId: OP_USER_ID,
          email: "OPS@gateward.dev",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
        env,
      ),
    ).toBe(true);
    expect(mocks.queryMock).not.toHaveBeenCalled();

    // Unverified account even with matching email -> NOT an operator
    expect(
      await isSentinelExcludedActor(
        {
          userId: NORMAL_USER_ID,
          email: "ops@gateward.dev",
          emailVerifiedAt: null,
        },
        env,
      ),
    ).toBe(false);

    // Operator telemetry is silently skipped
    const telResult = await recordSentinelTelemetry(
      {
        signalType: "auth.login_failed",
        actor: {
          userId: OP_USER_ID,
          email: "ops@gateward.dev",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
        routeKey: "POST /api/auth/login",
      },
      env,
    );
    expect(telResult).toEqual({
      recorded: false,
      reason: "operator_excluded",
    });
    expect(mocks.withTransactionMock).not.toHaveBeenCalled();

    // UserId-only lookup triggers DB verification once and excludes operator baselines/containments
    mocks.queryMock.mockResolvedValue({
      rows: [
        {
          email: "ops@gateward.dev",
          email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
        },
      ],
    });

    const baseResult = await upsertSentinelBaseline(
      {
        scopeType: "user",
        scopeKey: OP_USER_ID,
        metricKey: "transfers_per_hour",
        windowMinutes: 60,
        sampleCount: 10,
        meanValue: 2,
        stddevValue: 1,
        p95Value: 4,
        p99Value: 5,
      },
      env,
    );
    expect(baseResult).toEqual({
      updated: false,
      reason: "operator_excluded",
    });

    const containResult = await createTimeBoxedContainment(
      {
        targetType: "user",
        targetId: OP_USER_ID,
        actionType: "pow_step_up",
        ruleKey: "auth.credential_stuffing",
        ttlMinutes: 30,
        riskScore: 80,
        reasonCode: "VELOCITY_SPIKE",
      },
      env,
    );
    expect(containResult).toEqual({
      created: false,
      reason: "operator_excluded",
    });

    const active = await getActiveContainmentsForTarget(
      { targetType: "user", targetId: OP_USER_ID },
      env,
    );
    expect(active).toEqual([]);
    // Only the cached operator email lookup query ran; zero INSERT/SELECT containment queries ran.
    expect(mocks.queryMock).toHaveBeenCalledTimes(1);
  });

  it("records aligned telemetry buckets for standard users and enforces containment TTL & alert cooldowns", async () => {
    const clientQueryMock = vi.fn().mockResolvedValue({
      rows: [{ id: "evt-1" }],
    });
    mocks.withTransactionMock.mockImplementation(
      async (fn: (c: { query: typeof clientQueryMock }) => Promise<unknown>) =>
        fn({ query: clientQueryMock }),
    );

    const rec = await recordSentinelTelemetry(
      {
        signalType: "transfer.created",
        actor: {
          userId: NORMAL_USER_ID,
          email: "alice@example.com",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
        ipHash: "hash_1234",
        routeKey: "POST /api/transfers/init",
        statusCode: 200,
        weightPoints: 5,
        byteCount: 2048,
        bucketWindows: [5, 15, 60],
        metadata: { filename: "should-strip.pdf", chunk_count: 2 },
      },
      { OPERATOR_EMAILS: "ops@gateward.dev" },
    );
    expect(rec).toEqual({ recorded: true, eventId: "evt-1" });
    // 1 event insert + 1 batched UNNEST bucket upsert = 2 queries total
    expect(clientQueryMock).toHaveBeenCalledTimes(2);
    expect(String(clientQueryMock.mock.calls[1]?.[0])).toContain("FROM UNNEST(");
    const insertParams = clientQueryMock.mock.calls[0]?.[1] as unknown[];
    expect(insertParams[8]).toBe('{"chunk_count":2}');

    // Rejects invalid containment TTL (>24h) and non-reversible action names
    await expect(
      createTimeBoxedContainment({
        targetType: "user",
        targetId: NORMAL_USER_ID,
        actionType: "pow_step_up",
        ruleKey: "auth.credential_stuffing",
        ttlMinutes: 1441,
        riskScore: 50,
        reasonCode: "TEST",
      }),
    ).rejects.toThrow();

    await expect(
      createTimeBoxedContainment({
        targetType: "user",
        targetId: NORMAL_USER_ID,
        actionType: "permanent_ban" as never,
        ruleKey: "auth.credential_stuffing",
        ttlMinutes: 30,
        riskScore: 50,
        reasonCode: "TEST",
      }),
    ).rejects.toThrow();

    // Lift containment updates state to lifted cleanly
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: "cont-1",
          target_type: "user",
          target_id: NORMAL_USER_ID,
          action_type: "upload_cooldown",
          rule_key: "quota.storage_burst",
          state: "lifted",
          risk_score: 55,
          reason_code: "BURST",
          metadata_json: {},
          starts_at: new Date("2026-12-05T20:00:00.000Z"),
          expires_at: new Date("2026-12-05T20:30:00.000Z"),
          lifted_at: new Date("2026-12-05T20:10:00.000Z"),
          lifted_by_user_id: OP_USER_ID,
          lift_reason: "Verified false positive",
          created_at: new Date("2026-12-05T20:00:00.000Z"),
          updated_at: new Date("2026-12-05T20:10:00.000Z"),
        },
      ],
    });
    const lifted = await liftSentinelContainment({
      containmentId: "cont-1",
      liftedByUserId: OP_USER_ID,
      liftReason: "Verified false positive",
    });
    expect(lifted?.state).toBe("lifted");
    expect(lifted?.liftedByUserId).toBe(OP_USER_ID);

    // Alert outbox suppresses duplicate alert during active cooldown
    const alertTxQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [{ id: "existing-alert" }] }); // active cooldown
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof alertTxQuery }) => Promise<unknown>) =>
        fn({ query: alertTxQuery }),
    );
    const suppressed = await enqueueSentinelAlert({
      dedupeKey: "auth.credential_stuffing:ip:hash_1234",
      channel: "console",
      severity: "high",
      ruleKey: "auth.credential_stuffing",
      cooldownMinutes: 60,
      payload: { summary: "Burst detected", ipHash: "hash_1234" },
    });
    expect(suppressed).toEqual({
      enqueued: false,
      reason: "cooldown_active",
    });
  });
});
