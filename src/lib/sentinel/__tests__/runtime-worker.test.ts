import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getPoolMock: vi.fn(),
  checkDefaultStorageHealthMock: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    query: mocks.queryMock,
    withTransaction: mocks.withTransactionMock,
    getPool: mocks.getPoolMock,
  };
});

vi.mock("@/lib/storage/s3", () => ({
  checkDefaultStorageHealth: mocks.checkDefaultStorageHealthMock,
  deleteTransferPrefixObjects: vi.fn(),
  deleteRoomPrefixObjects: vi.fn(),
  deleteRoomItemPrefixObjects: vi.fn(),
}));

import { GET as powChallengeGet } from "@/app/api/security/pow-challenge/route";
import { dispatchBackgroundJobHandler, SUPPORTED_JOB_TYPES } from "@/lib/jobs/handlers";
import { isPeriodicJobType, PERIODIC_JOB_TYPES } from "@/lib/jobs/worker";
import {
  classifyAccountMaturityBand,
  pruneOldSentinelTelemetry,
  rollupSentinelBaselines,
} from "@/lib/sentinel/baselines";
import { invalidateSentinelOperatorCache } from "@/lib/sentinel/operator-blindness";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  getSentinelRuntimeStats,
  invalidateSentinelRuleCache,
  MAX_CONCURRENT_TELEMETRY_WRITES,
  resetSentinelRuntimeStatsForTests,
  resolveSteppedUpPowDifficulty,
  resolveTightenedRateLimit,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import {
  computeBucketStart,
  type SentinelContainment,
} from "@/lib/sentinel/types";

const OP_USER_ID = "11111111-1111-4111-8111-111111111111";
const NORMAL_USER_ID = "22222222-2222-4222-8222-222222222222";

function makeContainment(
  actionType: SentinelContainment["actionType"],
): SentinelContainment {
  return {
    id: "cont-1",
    targetType: "ip_hash",
    targetId: "hash_abc",
    actionType,
    ruleKey: "auth.credential_stuffing",
    state: "active",
    riskScore: 84,
    reasonCode: "THRESHOLD_BREACHED",
    metadata: {},
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 1800_000).toISOString(),
    liftedAt: null,
    liftedByUserId: null,
    liftReason: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe("Gateward Sentinel Live Runtime, Containments & Worker Sweep (Batch E)", () => {
  const originalDbUrl = process.env.DATABASE_URL;
  const originalOpEmails = process.env.OPERATOR_EMAILS;

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateSentinelOperatorCache();
    invalidateSentinelRuleCache();
    process.env.DATABASE_URL = "postgres://test:test@localhost:5432/gateward";
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
  });

  afterEach(() => {
    process.env.DATABASE_URL = originalDbUrl;
    process.env.OPERATOR_EMAILS = originalOpEmails;
  });

  it("keeps 0038_sentinel_periodic_job_index.sql synced with schema.sql and registers sentinel.sweep", () => {
    const rootDir = process.cwd();
    const migrationSql = fs.readFileSync(
      path.join(rootDir, "migrations", "0038_sentinel_periodic_job_index.sql"),
      "utf8",
    );
    const schemaSql = fs.readFileSync(
      path.join(rootDir, "src", "lib", "db", "schema.sql"),
      "utf8",
    );

    const expectedClause =
      "AND job_type IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep')";
    expect(migrationSql).toContain(expectedClause);
    expect(schemaSql).toContain(expectedClause);
    expect(PERIODIC_JOB_TYPES).toContain("sentinel.sweep");
    expect(SUPPORTED_JOB_TYPES).toContain("sentinel.sweep");
    expect(isPeriodicJobType("sentinel.sweep")).toBe(true);
  });

  it("enforces operator blindness, fail-safe error isolation, and live shadow evaluation in emitSentinelSignal", async () => {
    // Verified operator is completely invisible
    await emitSentinelSignal(
      {
        signalType: "auth.login_failed",
        routeKey: "POST /api/auth/login",
        ruleKey: "auth.credential_stuffing",
        actor: {
          userId: OP_USER_ID,
          email: "ops@gateward.dev",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
        ipHash: "hash_op",
      },
      process.env,
    );
    expect(mocks.queryMock).not.toHaveBeenCalled();
    expect(mocks.withTransactionMock).not.toHaveBeenCalled();

    // Fail-safe: DB errors inside emitSentinelSignal never reject
    mocks.queryMock.mockRejectedValueOnce(new Error("DB connection lost"));
    mocks.withTransactionMock.mockRejectedValueOnce(new Error("Tx error"));
    await expect(
      emitSentinelSignal(
        {
          signalType: "pow.failed",
          routeKey: "POW:dropbox_init",
          ruleKey: "network.pow_bypass_burst",
          ipHash: "hash_guest",
        },
        process.env,
      ),
    ).resolves.toBeUndefined();

    // Live shadow rule evaluation when bucket crosses threshold + score >= 75
    invalidateSentinelRuleCache();
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            rule_key: "network.pow_bypass_burst",
            display_name: "PoW burst",
            description: "Repeated PoW failures",
            domain: "network",
            mode: "shadow",
            weight: 45,
            window_minutes: 15,
            threshold_count: 10,
            containment_action: "rate_limit_tighten",
            containment_ttl_minutes: 30,
            cooldown_minutes: 60,
            updated_by_user_id: null,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      }) // getSentinelRuleConfig
      .mockResolvedValueOnce({
        rows: [{ event_count: 20, total_bytes: 0, risk_points: 20 }],
      }); // readBucketSummary

    const insertedAlertChannels: string[] = [];
    mocks.withTransactionMock.mockImplementation(
      async (fn: (c: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const q = vi.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
          if (sql.includes("INSERT INTO sentinel_telemetry_events")) {
            return { rows: [{ id: "evt-live-1" }] };
          }
          if (sql.includes("INSERT INTO sentinel_alert_outbox") && params) {
            insertedAlertChannels.push(String(params[1]));
            return {
              rows: [
                {
                  id: "alert-live-1",
                  dedupe_key: String(params[0]),
                  channel: String(params[1]),
                  severity: String(params[2]),
                  rule_key: "network.pow_bypass_burst",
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

    await emitSentinelSignal(
      {
        signalType: "pow.failed",
        routeKey: "POW:dropbox_init",
        ruleKey: "network.pow_bypass_burst",
        ipHash: "hash_guest_2",
      },
      process.env,
    );
    expect(insertedAlertChannels).toEqual(["console"]);

    const bucketReadCall = mocks.queryMock.mock.calls.find(
      (call) =>
        typeof call[0] === "string" &&
        call[0].includes("FROM sentinel_telemetry_buckets"),
    );
    const sinceParam = bucketReadCall?.[1]?.[4] as string | undefined;
    expect(sinceParam).toBeDefined();
    expect(sinceParam).toBe(
      computeBucketStart(new Date(sinceParam!), 15).toISOString(),
    );
  });

  it("enforces all 5 reversible containment actions with operator immunity and fail-open behavior", async () => {
    // 1. Rate limit tightening halves maxRequests (floor 1)
    const tightenHit = {
      containment: makeContainment("rate_limit_tighten"),
      retryAfterSeconds: 900,
    };
    expect(
      resolveTightenedRateLimit(
        { prefix: "auth", maxRequests: 10, windowSeconds: 900 },
        tightenHit,
      ).maxRequests,
    ).toBe(5);
    expect(
      resolveTightenedRateLimit(
        { prefix: "tiny", maxRequests: 1, windowSeconds: 60 },
        tightenHit,
      ).maxRequests,
    ).toBe(1);

    // 2. PoW step-up adds +4 bits (capped at 24, skipped when base=0)
    const powHit = {
      containment: makeContainment("pow_step_up"),
      retryAfterSeconds: 900,
    };
    expect(resolveSteppedUpPowDifficulty(12, powHit)).toBe(16);
    expect(resolveSteppedUpPowDifficulty(22, powHit)).toBe(24);
    expect(resolveSteppedUpPowDifficulty(0, powHit)).toBe(0);

    // 3. Pause/cooldown/throttle responses emit 429 + Retry-After + structured reversible codes
    const linkPauseRes = sentinelContainmentResponse({
      containment: makeContainment("link_creation_pause"),
      retryAfterSeconds: 120,
    });
    expect(linkPauseRes.status).toBe(429);
    expect(linkPauseRes.headers.get("Retry-After")).toBe("120");
    expect(((await linkPauseRes.json()) as { code: string }).code).toBe(
      "SENTINEL_LINK_CREATION_PAUSED",
    );

    const uploadCooldownRes = sentinelContainmentResponse({
      containment: makeContainment("upload_cooldown"),
      retryAfterSeconds: 300,
    });
    expect(((await uploadCooldownRes.json()) as { code: string }).code).toBe(
      "SENTINEL_UPLOAD_COOLDOWN",
    );

    const guestThrottleRes = sentinelContainmentResponse({
      containment: makeContainment("guest_access_throttle"),
      retryAfterSeconds: 60,
    });
    expect(((await guestThrottleRes.json()) as { code: string }).code).toBe(
      "SENTINEL_GUEST_THROTTLED",
    );

    // 4. Operator actor returns null (zero DB calls) and DB errors fail open
    expect(
      await checkActiveSentinelContainment({
        targetType: "user",
        targetId: OP_USER_ID,
        actions: ["link_creation_pause"],
        actor: {
          userId: OP_USER_ID,
          email: "ops@gateward.dev",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
      }),
    ).toBeNull();
    expect(mocks.queryMock).not.toHaveBeenCalled();

    mocks.queryMock.mockRejectedValueOnce(new Error("DB timeout"));
    expect(
      await checkActiveSentinelContainment({
        targetType: "user",
        targetId: NORMAL_USER_ID,
        actions: ["link_creation_pause"],
      }),
    ).toBeNull();
  });

  it("rolls up cohort/user baselines excluding verified operators and prunes expired telemetry", async () => {
    const now = Date.now();
    expect(classifyAccountMaturityBand(new Date(now - 2 * 86_400_000), now)).toBe(
      "new",
    );
    expect(
      classifyAccountMaturityBand(new Date(now - 14 * 86_400_000), now),
    ).toBe("warming");
    expect(
      classifyAccountMaturityBand(new Date(now - 60 * 86_400_000), now),
    ).toBe("established");

    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            user_id: OP_USER_ID,
            email: "ops@gateward.dev",
            email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
            plan_tier: "team",
            user_created_at: new Date(now - 90 * 86_400_000),
            signal_type: "transfer.created",
            sample_count: 10,
            mean_val: 5,
            stddev_val: 1,
            p95_val: 7,
            p99_val: 8,
          },
          {
            user_id: NORMAL_USER_ID,
            email: "alice@example.com",
            email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
            plan_tier: "pro",
            user_created_at: new Date(now - 3 * 86_400_000),
            signal_type: "transfer.created",
            sample_count: 8,
            mean_val: 4,
            stddev_val: 1.5,
            p95_val: 6,
            p99_val: 7,
          },
        ],
      })
      .mockResolvedValue({
        rows: [
          {
            id: "base-1",
            scope_type: "user",
            scope_key: NORMAL_USER_ID,
            metric_key: "transfer.created",
            window_minutes: 60,
            plan_tier: "pro",
            maturity_band: "new",
            sample_count: 8,
            mean_value: 4,
            stddev_value: 1.5,
            p95_value: 6,
            p99_value: 7,
            last_computed_at: new Date(),
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      });

    const rollup = await rollupSentinelBaselines(process.env);
    expect(rollup).toEqual({ cohortsUpdated: 1, usersUpdated: 1 });

    // Retention pruning returns exact deleted counts
    mocks.queryMock.mockReset();
    mocks.queryMock
      .mockResolvedValueOnce({ rowCount: 42, rows: [] })
      .mockResolvedValueOnce({ rowCount: 7, rows: [] });
    const pruned = await pruneOldSentinelTelemetry();
    expect(pruned).toEqual({ eventsPruned: 42, bucketsPruned: 7 });
  });

  it("dispatches sentinel.sweep through background job handler", async () => {
    const mockClient = {
      query: vi.fn().mockResolvedValueOnce({ rows: [{ acquired: false }] }),
      release: vi.fn(),
    };
    mocks.getPoolMock.mockReturnValue({
      connect: vi.fn().mockResolvedValue(mockClient),
    });

    await expect(
      dispatchBackgroundJobHandler("sentinel.sweep", {}),
    ).resolves.toBeUndefined();
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it("elevates GET /api/security/pow-challenge difficulty during pow_step_up containment and exempts verified operators", async () => {
    const prevBits = process.env.POW_DIFFICULTY_BITS;
    const prevSecret = process.env.POW_HMAC_SECRET;
    process.env.POW_DIFFICULTY_BITS = "12";
    process.env.POW_HMAC_SECRET = "test-pow-secret-0123456789abcdef";

    try {
      // 1. Anonymous caller with active pow_step_up containment gets 12 + 4 = 16 bits
      mocks.withTransactionMock.mockImplementationOnce(
        async (fn: (c: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) =>
          fn({ query: vi.fn().mockResolvedValue({ rows: [{ count: 1 }] }) }),
      );
      mocks.queryMock
        .mockResolvedValueOnce({ rows: [] }) // rate_limit_tighten check
        .mockResolvedValueOnce({
          rows: [
            {
              id: "cont-pow-1",
              target_type: "ip_hash",
              target_id: "hash_guest",
              action_type: "pow_step_up",
              rule_key: "auth.credential_stuffing",
              state: "active",
              risk_score: 84,
              reason_code: "THRESHOLD_BREACHED",
              metadata_json: {},
              starts_at: new Date(),
              expires_at: new Date(Date.now() + 1_800_000),
              lifted_at: null,
              lifted_by_user_id: null,
              lift_reason: null,
              created_at: new Date(),
              updated_at: new Date(),
            },
          ],
        }); // pow_step_up check

      const steppedRes = await powChallengeGet(
        new Request(
          "https://gateward.dev/api/security/pow-challenge?purpose=abuse_report",
          { headers: { "x-forwarded-for": "198.51.100.77" } },
        ),
      );
      expect(steppedRes.status).toBe(200);
      const steppedJson = (await steppedRes.json()) as {
        difficulty_bits: number;
      };
      expect(steppedJson.difficulty_bits).toBe(16);

      // 2. Verified operator stays at base difficulty (12 bits)
      mocks.queryMock.mockReset();
      mocks.withTransactionMock.mockImplementationOnce(
        async (fn: (c: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) =>
          fn({ query: vi.fn().mockResolvedValue({ rows: [{ count: 1 }] }) }),
      );
      const opRow = {
        session_id: "sess-op-1",
        user_id: OP_USER_ID,
        email: "ops@gateward.dev",
        email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
        suspended_at: null,
        draft_settings_json: null,
        preview_plan_tier: null,
        sandbox_expires_at: null,
      };
      mocks.queryMock
        .mockResolvedValueOnce({ rows: [opRow] }) // enforceIpRateLimit operator check
        .mockResolvedValueOnce({ rows: [opRow] }); // pow-challenge route operator check

      const opRes = await powChallengeGet(
        new Request(
          "https://gateward.dev/api/security/pow-challenge?purpose=abuse_report",
          {
            headers: {
              "x-forwarded-for": "198.51.100.77",
              cookie: "gw_session=operator_session_token_value_12345",
            },
          },
        ),
      );
      expect(opRes.status).toBe(200);
      const opJson = (await opRes.json()) as { difficulty_bits: number };
      expect(opJson.difficulty_bits).toBe(12);
    } finally {
      process.env.POW_DIFFICULTY_BITS = prevBits;
      process.env.POW_HMAC_SECRET = prevSecret;
    }
  });

  it("feeds correlatedSignalsCount, resolves plan_override_tier cohorts, formats resource 429s, and tracks dropped telemetry", async () => {
    resetSentinelRuntimeStatsForTests();

    // 1. Resource-target containment response returns SENTINEL_RESOURCE_PAUSED
    const resContainment: SentinelContainment = {
      ...makeContainment("upload_cooldown"),
      targetType: "resource",
      targetId: "55555555-5555-4555-8555-555555555555",
      ruleKey: "abuse.report_cluster",
    };
    const resourceResp = sentinelContainmentResponse({
      containment: resContainment,
      retryAfterSeconds: 600,
    });
    expect(resourceResp.status).toBe(429);
    const resourceJson = (await resourceResp.json()) as { code: string };
    expect(resourceJson.code).toBe("SENTINEL_RESOURCE_PAUSED");

    // 2. rollupSentinelBaselines uses active plan_override_tier for cohort grouping
    const now = Date.now();
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            user_id: NORMAL_USER_ID,
            email: "override@example.com",
            email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
            plan_tier: "free",
            plan_override_tier: "team",
            plan_override_expires_at: null,
            user_created_at: new Date(now - 10 * 86_400_000),
            signal_type: "transfer.created",
            sample_count: 6,
            mean_val: 3,
            stddev_val: 1,
            p95_val: 5,
            p99_val: 6,
          },
        ],
      })
      .mockResolvedValue({ rows: [{ id: "b-override" }] });

    await rollupSentinelBaselines(process.env);
    const batchCall = mocks.queryMock.mock.calls.find(
      (call) =>
        typeof call[0] === "string" &&
        call[0].includes("INSERT INTO sentinel_baselines"),
    );
    const cohortArgs = batchCall?.[1] as unknown[][] | undefined;
    expect(cohortArgs?.[4]).toContain("team");

    // 3. Concurrent saturation increments droppedTelemetryWrites in getSentinelRuntimeStats()
    let releaseFirst!: () => void;
    const blocker = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    invalidateSentinelRuleCache();
    mocks.queryMock.mockImplementation(async () => {
      await blocker;
      return { rows: [] };
    });

    const pendingCalls: Promise<void>[] = [];
    for (let i = 0; i < MAX_CONCURRENT_TELEMETRY_WRITES + 2; i += 1) {
      pendingCalls.push(
        emitSentinelSignal(
          {
            signalType: "pow.failed",
            routeKey: "POW:abuse_report",
            ipHash: `hash_sat_${i}`,
          },
          process.env,
        ),
      );
    }

    const statsDuring = getSentinelRuntimeStats();
    expect(statsDuring.activeTelemetryWrites).toBe(
      MAX_CONCURRENT_TELEMETRY_WRITES,
    );
    expect(statsDuring.droppedTelemetryWrites).toBe(2);

    releaseFirst();
    await Promise.all(pendingCalls);
    expect(getSentinelRuntimeStats().activeTelemetryWrites).toBe(0);
    resetSentinelRuntimeStatsForTests();
  });

  it("records auth.recovery_failed telemetry cleanly against auth.mfa_bruteforce", async () => {
    invalidateSentinelRuleCache();
    mocks.queryMock.mockReset();
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            rule_key: "auth.mfa_bruteforce",
            display_name: "MFA / recovery verification brute-force",
            description: "Repeated invalid MFA or recovery attempts.",
            domain: "auth",
            mode: "shadow",
            weight: 45,
            window_minutes: 15,
            threshold_count: 8,
            containment_action: "rate_limit_tighten",
            containment_ttl_minutes: 30,
            cooldown_minutes: 60,
            updated_by_user_id: null,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            signal_type: "auth.recovery_failed",
            event_count: 2,
          },
        ],
      });

    const txQueryMock = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO sentinel_telemetry_events")) {
        return { rows: [{ id: "evt-rec-1" }] };
      }
      if (sql.includes("INSERT INTO sentinel_metric_buckets")) {
        return { rows: [{ event_count: 2 }] };
      }
      return { rows: [] };
    });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof txQueryMock }) => Promise<unknown>) =>
        fn({ query: txQueryMock }),
    );

    await emitSentinelSignal(
      {
        signalType: "auth.recovery_failed",
        severity: "medium",
        routeKey: "POST /api/auth/recovery/complete",
        statusCode: 401,
        ruleKey: "auth.mfa_bruteforce",
        ipHash: "hash_rec_1",
        targetType: "ip_hash",
        targetId: "hash_rec_1",
      },
      process.env,
    );

    const eventInsertCall = txQueryMock.mock.calls.find(
      (call) =>
        typeof call[0] === "string" &&
        call[0].includes("INSERT INTO sentinel_telemetry_events"),
    );
    expect(eventInsertCall).toBeDefined();
    expect(eventInsertCall?.[1]).toEqual(
      expect.arrayContaining(["auth.recovery_failed", "medium", "POST /api/auth/recovery/complete"]),
    );
  });
});
