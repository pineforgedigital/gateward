import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getPoolMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  checkDefaultStorageHealthMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  sendEmailMock: vi.fn(),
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

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getCurrentSession: mocks.getCurrentSessionMock,
  };
});

vi.mock("@/lib/storage/s3", () => ({
  checkDefaultStorageHealth: mocks.checkDefaultStorageHealthMock,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: mocks.insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceUserRateLimit: vi.fn().mockResolvedValue(null),
  };
});

vi.mock("@/lib/email/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/mailer")>();
  return {
    ...actual,
    sendEmail: mocks.sendEmailMock,
  };
});

import { GET as sentinelOverviewGet } from "@/app/api/operator/sentinel/overview/route";
import { PATCH as sentinelRulesPatch } from "@/app/api/operator/sentinel/rules/route";
import { POST as sentinelSweepPost } from "@/app/api/operator/sentinel/sweep/route";
import { POST as sentinelTriagePost } from "@/app/api/operator/sentinel/containments/[id]/triage/route";
import { dispatchPendingSentinelAlerts } from "@/lib/sentinel/alerts";
import {
  getCachedSentinelRuleConfig,
  invalidateSentinelRuleCache,
} from "@/lib/sentinel/runtime";
import { invalidateSentinelOperatorCache } from "@/lib/sentinel/operator-blindness";
import {
  computeSentinelScore,
  evaluateAndApplySentinelRule,
} from "@/lib/sentinel/scoring";
import {
  DEFAULT_SENTINEL_RULES,
  type SentinelRuleConfig,
} from "@/lib/sentinel/types";
import { withSentinelSweepLock } from "@/lib/sentinel/repository";
import {
  deriveSentinelWatchdogSnapshot,
  runSentinelSweep,
  runSentinelWatchdogs,
  type SentinelRawHealthSignals,
} from "@/lib/sentinel/watchdogs";

const OP_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const CONT_ID = "33333333-3333-4333-8333-333333333333";

function makeRule(overrides?: Partial<SentinelRuleConfig>): SentinelRuleConfig {
  return {
    ruleKey: "auth.credential_stuffing",
    displayName: "Credential stuffing burst",
    description: "Elevated failed logins.",
    domain: "auth",
    mode: "enforce",
    weight: 45,
    windowMinutes: 15,
    thresholdCount: 10,
    containmentAction: "pow_step_up",
    containmentTtlMinutes: 30,
    cooldownMinutes: 60,
    updatedByUserId: null,
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    ...overrides,
  };
}

function makeHealthySignals(
  overrides?: Partial<SentinelRawHealthSignals>,
): SentinelRawHealthSignals {
  return {
    emailConfigured: true,
    usingResendApi: true,
    isProduction: true,
    emailSent24h: 20,
    emailFailed24h: 0,
    emailDeadLetter24h: 0,
    emailDailyQuota: 100,
    storageHealthy: true,
    activeStorageBytes: 1024 * 1024 * 50,
    storageQuotaBytes: 10 * 1024 * 1024 * 1024,
    unpurgedExpiredOrBurned: 0,
    dbHealthy: true,
    dbLatencyMs: 12,
    poolTotal: 2,
    poolIdle: 2,
    poolWaiting: 0,
    poolMax: 10,
    jobsPending: 0,
    jobsFailed: 0,
    jobsDeadLetter: 0,
    jobsOverdue: 0,
    lastJobCompletedAt: "2026-12-05T20:00:00.000Z",
    webhookPending24h: 0,
    webhookFailed24h: 0,
    webhookDeadLetter24h: 0,
    billingEvents24h: 3,
    ...overrides,
  };
}

function makeOperatorSession(options?: {
  email?: string;
  stepUp?: boolean;
}): AuthenticatedSession {
  const future = new Date(Date.now() + 15 * 60_000).toISOString();
  return {
    sessionId: "sess-op",
    user: {
      id: OP_ID,
      email: options?.email ?? "ops@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: "team",
      emailVerifiedAt: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    operatorUnlockedUntil: future,
    operatorStepUpUntil: options?.stepUp ? future : null,
  };
}

describe("Gateward Sentinel Scoring, Alerts & Watchdogs (Batch D)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateSentinelOperatorCache();
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
  });

  it("enforces Tripwire + Score >= 75 and maturity/tier calibration in computeSentinelScore", () => {
    const rule = makeRule({ weight: 45, thresholdCount: 10 });

    // Tripwire fired (10 >= 10), but score is only 45 (< 75) -> no containment
    const tripwireOnly = computeSentinelScore({
      rule,
      observedCount: 10,
      correlatedSignalsCount: 1,
    });
    expect(tripwireOnly.tripwireFired).toBe(true);
    expect(tripwireOnly.score).toBe(45);
    expect(tripwireOnly.meetsContainmentThreshold).toBe(false);

    // High score via heavy weight/correlation without tripwire (observed 8 < 10) -> no containment
    const scoreWithoutTripwire = computeSentinelScore({
      rule: makeRule({ weight: 90, thresholdCount: 10 }),
      observedCount: 8,
      correlatedSignalsCount: 2,
    });
    expect(scoreWithoutTripwire.tripwireFired).toBe(false);
    expect(scoreWithoutTripwire.score).toBeGreaterThanOrEqual(75);
    expect(scoreWithoutTripwire.meetsContainmentThreshold).toBe(false);

    // Both tripwire + score >= 75 -> meets containment threshold
    const both = computeSentinelScore({
      rule,
      observedCount: 20,
      correlatedSignalsCount: 2,
      maturityBand: "new",
      planTier: "free",
    });
    expect(both.tripwireFired).toBe(true);
    expect(both.score).toBe(100);
    expect(both.meetsContainmentThreshold).toBe(true);

    // Established Team account receives dampened score compared to new Free account
    const establishedTeam = computeSentinelScore({
      rule,
      observedCount: 15,
      correlatedSignalsCount: 2,
      maturityBand: "established",
      planTier: "team",
    });
    const newFree = computeSentinelScore({
      rule,
      observedCount: 15,
      correlatedSignalsCount: 2,
      maturityBand: "new",
      planTier: "free",
    });
    expect(establishedTeam.score).toBeLessThan(newFree.score);
  });

  it("respects operator blindness, off/shadow/enforce modes, and the global circuit breaker", async () => {
    const env = {
      OPERATOR_EMAILS: "ops@gateward.dev",
      SENTINEL_MAX_ACTIVE_CONTAINMENTS: "5",
    };

    // Operator actor is always excluded
    const opRes = await evaluateAndApplySentinelRule(
      {
        rule: makeRule({ mode: "enforce" }),
        observedCount: 50,
        correlatedSignalsCount: 3,
        targetType: "user",
        targetId: OP_ID,
        actor: {
          userId: OP_ID,
          email: "ops@gateward.dev",
          emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        },
      },
      env,
    );
    expect(opRes).toEqual({ decision: "excluded_operator" });
    expect(mocks.queryMock).not.toHaveBeenCalled();

    // Shadow mode emits console-only alert without creating a containment
    const shadowTxQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // advisory lock
      .mockResolvedValueOnce({ rows: [] }) // no cooldown
      .mockResolvedValueOnce({
        rows: [
          {
            id: "alert-shadow-1",
            dedupe_key: "shadow:auth.credential_stuffing:ip_hash:h1",
            channel: "console",
            severity: "critical",
            rule_key: "auth.credential_stuffing",
            containment_id: null,
            status: "pending",
            cooldown_until: new Date("2026-12-05T23:00:00.000Z"),
            attempts: 0,
            max_attempts: 5,
            next_attempt_at: new Date("2026-12-05T22:00:00.000Z"),
            sent_at: null,
            last_error: null,
            payload_json: { summary: "Shadow alert" },
            created_at: new Date("2026-12-05T22:00:00.000Z"),
            updated_at: new Date("2026-12-05T22:00:00.000Z"),
          },
        ],
      });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof shadowTxQuery }) => Promise<unknown>) =>
        fn({ query: shadowTxQuery }),
    );

    const shadowRes = await evaluateAndApplySentinelRule(
      {
        rule: makeRule({ mode: "shadow" }),
        observedCount: 25,
        correlatedSignalsCount: 2,
        targetType: "ip_hash",
        targetId: "h1",
      },
      env,
    );
    expect(shadowRes.decision).toBe("shadow_alert");
    expect(mocks.queryMock).not.toHaveBeenCalled(); // no containment INSERT

    // Enforce mode halts new containment when circuit breaker cap is reached (serialized inside one tx)
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof shadowTxQuery }) => Promise<unknown>) => {
        const q = vi
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // pg_advisory_xact_lock
          .mockResolvedValueOnce({ rows: [] }) // no existing active containment
          .mockResolvedValueOnce({ rows: [{ count: 5 }] }); // activeCount >= maxActive
        return fn({ query: q });
      },
    );
    mocks.withTransactionMock.mockImplementation(
      async (fn: (c: { query: typeof shadowTxQuery }) => Promise<unknown>) => {
        const q = vi
          .fn()
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({
            rows: [
              {
                id: "alert-cb",
                dedupe_key: "cb",
                channel: "console",
                severity: "critical",
                rule_key: "auth.credential_stuffing",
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
          });
        return fn({ query: q });
      },
    );

    const cbRes = await evaluateAndApplySentinelRule(
      {
        rule: makeRule({ mode: "enforce" }),
        observedCount: 25,
        correlatedSignalsCount: 2,
        targetType: "ip_hash",
        targetId: "h2",
      },
      env,
    );
    expect(cbRes.decision).toBe("circuit_breaker_open");

    // Existing active containment for the same target & rule is reused idempotently inside the atomic lock
    mocks.queryMock.mockReset();
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof shadowTxQuery }) => Promise<unknown>) => {
        const q = vi
          .fn()
          .mockResolvedValueOnce({ rows: [] }) // pg_advisory_xact_lock
          .mockResolvedValueOnce({
            rows: [
              {
                id: CONT_ID,
                target_type: "ip_hash",
                target_id: "h2",
                action_type: "pow_step_up",
                rule_key: "auth.credential_stuffing",
                state: "active",
                risk_score: 80,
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
          });
        return fn({ query: q });
      },
    );
    const reusedRes = await evaluateAndApplySentinelRule(
      {
        rule: makeRule({ mode: "enforce" }),
        observedCount: 30,
        correlatedSignalsCount: 2,
        targetType: "ip_hash",
        targetId: "h2",
      },
      env,
    );
    expect(reusedRes.decision).toBe("contained");
    if (reusedRes.decision === "contained") {
      expect(reusedRes.containment.id).toBe(CONT_ID);
      expect(reusedRes.alertEnqueued).toBe(false);
    }
    expect(mocks.queryMock).not.toHaveBeenCalled();

    // All 7 default rules reach >= 75 on a 2x burst for new/free or IP targets
    for (const defRule of DEFAULT_SENTINEL_RULES) {
      const scoreOut = computeSentinelScore({
        rule: {
          ...defRule,
          updatedByUserId: null,
          createdAt: "2026-12-05T00:00:00.000Z",
          updatedAt: "2026-12-05T00:00:00.000Z",
        },
        observedCount: defRule.thresholdCount * 2,
        correlatedSignalsCount: 1,
        planTier:
          defRule.domain === "transfer" || defRule.domain === "quota"
            ? "free"
            : undefined,
        maturityBand:
          defRule.domain === "transfer" || defRule.domain === "quota"
            ? "new"
            : undefined,
      });
      expect(
        scoreOut.meetsContainmentThreshold,
        `${defRule.ruleKey} scored ${scoreOut.score}`,
      ).toBe(true);
    }
  });

  it("derives all 5 watchdog statuses accurately and suppresses email alerts when email is impaired", async () => {
    const healthy = deriveSentinelWatchdogSnapshot(makeHealthySignals());
    expect(healthy.overallStatus).toBe("healthy");
    expect(healthy.checks).toHaveLength(5);

    // Idle DB connections (e.g. 8 idle / 0 active / 0 waiting / max 10) must not trigger false pool warnings
    const idlePoolSnap = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({
        poolTotal: 8,
        poolIdle: 8,
        poolWaiting: 0,
        poolMax: 10,
      }),
    );
    expect(
      idlePoolSnap.checks.find((c) => c.id === "database_pool")?.status,
    ).toBe("healthy");

    const degraded = deriveSentinelWatchdogSnapshot(
      makeHealthySignals({
        emailDeadLetter24h: 2,
        unpurgedExpiredOrBurned: 120,
        poolWaiting: 1,
        jobsDeadLetter: 3,
        webhookDeadLetter24h: 1,
      }),
    );
    expect(degraded.overallStatus).toBe("degraded");
    expect(degraded.checks.every((c) => c.status === "degraded")).toBe(true);

    // When email watchdog itself is degraded, runSentinelWatchdogs must ONLY enqueue console alerts
    mocks.checkDefaultStorageHealthMock.mockResolvedValue(true);
    mocks.getPoolMock.mockReturnValue({ totalCount: 1, idleCount: 1, waitingCount: 0 });
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }) // SELECT 1
      .mockResolvedValueOnce({ rows: [{ active_bytes: "1000", unpurged_count: 150 }] }) // transfers
      .mockResolvedValueOnce({
        rows: [
          {
            email_sent_24h: 98,
            email_failed_24h: 0,
            email_dead_letter_24h: 1,
            pending_count: 0,
            failed_count: 0,
            dead_letter_count: 0,
            overdue_count: 0,
            last_completed_at: new Date(),
          },
        ],
      }) // background_jobs
      .mockResolvedValueOnce({
        rows: [{ pending_24h: 0, failed_24h: 0, dead_letter_24h: 0 }],
      }) // webhook_deliveries
      .mockResolvedValueOnce({ rows: [{ events_24h: 0 }] }); // billing_webhook_events

    const enqueuedChannels: string[] = [];
    mocks.withTransactionMock.mockImplementation(
      async (fn: (c: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const q = vi.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
          if (sql.includes("INSERT INTO sentinel_alert_outbox") && params) {
            enqueuedChannels.push(String(params[1]));
            return {
              rows: [
                {
                  id: `alert-${enqueuedChannels.length}`,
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

    const watchdogRun = await runSentinelWatchdogs({
      NODE_ENV: "production",
      RESEND_API_KEY: "re_test_key",
      OPERATOR_EMAILS: "ops@gateward.dev",
    });
    expect(watchdogRun.alertsEnqueued).toBe(2); // console for email_quota + storage_reaper
    expect(enqueuedChannels).toEqual(["console", "console"]);
  });

  it("dispatches outbox alerts safely and skips concurrent sweeps when advisory lock is held", async () => {
    // 1. Outbox dispatch handles console + degraded email gracefully without throwing
    const claimedRows = [
      {
        id: "a1",
        dedupe_key: "k1",
        channel: "console",
        severity: "high",
        rule_key: "auth.credential_stuffing",
        containment_id: null,
        status: "pending",
        cooldown_until: new Date(),
        attempts: 0,
        max_attempts: 5,
        next_attempt_at: new Date(),
        sent_at: null,
        last_error: null,
        payload_json: { summary: "Console alert" },
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: "a2",
        dedupe_key: "k2",
        channel: "email",
        severity: "high",
        rule_key: "auth.credential_stuffing",
        containment_id: null,
        status: "pending",
        cooldown_until: new Date(),
        attempts: 0,
        max_attempts: 5,
        next_attempt_at: new Date(),
        sent_at: null,
        last_error: null,
        payload_json: { summary: "Email alert", target_prefix: "abcdef123456" },
        created_at: new Date(),
        updated_at: new Date(),
      },
    ];

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) =>
        fn({ query: vi.fn().mockResolvedValue({ rows: claimedRows }) }),
    );
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ ...claimedRows[0], status: "sent" }] })
      .mockResolvedValueOnce({ rows: [{ ...claimedRows[1], status: "pending", attempts: 1 }] });

    const failingSend = vi.fn().mockRejectedValue(new Error("Resend 503"));
    const dispatchRes = await dispatchPendingSentinelAlerts({
      env: { OPERATOR_EMAILS: "ops@gateward.dev", NODE_ENV: "development" },
      sendEmailFn: failingSend,
    });
    expect(dispatchRes).toEqual({
      claimed: 2,
      sent: 1,
      retried: 1,
      failed: 0,
      degradedEmail: true,
    });

    // 2. Concurrent sweep returns skippedDueToLock when pg_try_advisory_lock is false
    const mockClient = {
      query: vi.fn().mockResolvedValueOnce({ rows: [{ acquired: false }] }),
      release: vi.fn(),
    };
    mocks.getPoolMock.mockReturnValue({
      connect: vi.fn().mockResolvedValue(mockClient),
    });

    const sweepRes = await runSentinelSweep();
    expect(sweepRes).toEqual({
      skippedDueToLock: true,
      expiredContainments: 0,
      alertsEnqueued: 0,
      baselines: null,
      pruned: null,
      dispatch: null,
      snapshot: null,
    });
    expect(mockClient.release).toHaveBeenCalledTimes(1);

    // Unlock failure must pass release(true) so a locked pooled session is destroyed instead of reused
    const brokenLockClient = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [{ acquired: true }] })
        .mockRejectedValueOnce(new Error("unlock timeout")),
      release: vi.fn(),
    };
    mocks.getPoolMock.mockReturnValue({
      connect: vi.fn().mockResolvedValue(brokenLockClient),
    });
    await expect(withSentinelSweepLock(async () => "ok")).resolves.toEqual({
      acquired: true,
      result: "ok",
    });
    expect(brokenLockClient.release).toHaveBeenCalledWith(true);

    // Email impairment short-circuits subsequent email alerts in the batch without calling sendEmailFn
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) =>
        fn({ query: vi.fn().mockResolvedValue({ rows: [claimedRows[1]] }) }),
    );
    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ ...claimedRows[1], status: "pending", attempts: 1 }],
    });
    const skippedSend = vi.fn();
    const impairedRes = await dispatchPendingSentinelAlerts({
      env: { OPERATOR_EMAILS: "ops@gateward.dev", NODE_ENV: "development" },
      sendEmailFn: skippedSend,
      emailImpaired: true,
    });
    expect(skippedSend).not.toHaveBeenCalled();
    expect(impairedRes.retried).toBe(1);
    expect(impairedRes.degradedEmail).toBe(true);
  });

  it("enforces operator 404 stealth and Passkey step-up on /api/operator/sentinel/* routes", async () => {
    // Non-operator gets 404 on overview and sweep
    mocks.getCurrentSessionMock.mockResolvedValue({
      sessionId: "sess-user",
      user: {
        id: USER_ID,
        email: "user@example.com",
        publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        planTier: "free",
        emailVerifiedAt: "2026-12-01T00:00:00.000Z",
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    });

    const nonOpOverview = await sentinelOverviewGet(
      new Request("https://gateward.dev/api/operator/sentinel/overview"),
    );
    expect(nonOpOverview.status).toBe(404);

    const nonOpSweep = await sentinelSweepPost(
      new Request("https://gateward.dev/api/operator/sentinel/sweep", {
        method: "POST",
      }),
    );
    expect(nonOpSweep.status).toBe(404);

    // Operator without step-up cannot switch rule to enforce (403 STEP_UP_REQUIRED)
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: false }),
    );
    const noStepUpRuleRes = await sentinelRulesPatch(
      new Request("https://gateward.dev/api/operator/sentinel/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleKey: "auth.credential_stuffing",
          mode: "enforce",
        }),
      }),
    );
    expect(noStepUpRuleRes.status).toBe(403);
    const noStepUpJson = (await noStepUpRuleRes.json()) as { code?: string };
    expect(noStepUpJson.code).toBe("STEP_UP_REQUIRED");

    // Operator with active step-up succeeds and writes governance audit event
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: true }),
    );
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            rule_key: "auth.credential_stuffing",
            display_name: "Credential stuffing burst",
            description: "Elevated failed logins.",
            domain: "auth",
            mode: "shadow",
            weight: 40,
            window_minutes: 15,
            threshold_count: 12,
            containment_action: "pow_step_up",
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
            rule_key: "auth.credential_stuffing",
            display_name: "Credential stuffing burst",
            description: "Elevated failed logins.",
            domain: "auth",
            mode: "enforce",
            weight: 40,
            window_minutes: 15,
            threshold_count: 12,
            containment_action: "pow_step_up",
            containment_ttl_minutes: 30,
            cooldown_minutes: 60,
            updated_by_user_id: OP_ID,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: unknown) => Promise<unknown>) => fn({}),
    );

    const elevatedRes = await sentinelRulesPatch(
      new Request("https://gateward.dev/api/operator/sentinel/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleKey: "auth.credential_stuffing",
          mode: "enforce",
        }),
      }),
    );
    expect(elevatedRes.status).toBe(200);
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledTimes(1);

    // Operator without step-up cannot tune parameters OR downgrade an already-enforcing rule
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: false }),
    );
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          rule_key: "auth.credential_stuffing",
          display_name: "Credential stuffing burst",
          description: "Elevated failed logins.",
          domain: "auth",
          mode: "enforce",
          weight: 40,
          window_minutes: 15,
          threshold_count: 12,
          containment_action: "pow_step_up",
          containment_ttl_minutes: 30,
          cooldown_minutes: 60,
          updated_by_user_id: OP_ID,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });
    const downgradeNoStepUp = await sentinelRulesPatch(
      new Request("https://gateward.dev/api/operator/sentinel/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleKey: "auth.credential_stuffing",
          mode: "off",
        }),
      }),
    );
    expect(downgradeNoStepUp.status).toBe(403);
    expect(((await downgradeNoStepUp.json()) as { code?: string }).code).toBe(
      "STEP_UP_REQUIRED",
    );
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: true }),
    );

    // PATCH /api/operator/sentinel/rules invalidates the 15s runtime rule cache immediately
    const dbEnv = {
      DATABASE_URL: "postgres://test:test@localhost:5432/gateward",
      OPERATOR_EMAILS: "ops@gateward.dev",
    };
    invalidateSentinelRuleCache();
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            rule_key: "auth.credential_stuffing",
            display_name: "Credential stuffing burst",
            description: "Elevated failed logins.",
            domain: "auth",
            mode: "shadow",
            weight: 40,
            window_minutes: 15,
            threshold_count: 12,
            containment_action: "pow_step_up",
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
            rule_key: "auth.credential_stuffing",
            display_name: "Credential stuffing burst",
            description: "Elevated failed logins.",
            domain: "auth",
            mode: "shadow",
            weight: 40,
            window_minutes: 15,
            threshold_count: 12,
            containment_action: "pow_step_up",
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
            rule_key: "auth.credential_stuffing",
            display_name: "Credential stuffing burst",
            description: "Elevated failed logins.",
            domain: "auth",
            mode: "off",
            weight: 40,
            window_minutes: 15,
            threshold_count: 12,
            containment_action: "pow_step_up",
            containment_ttl_minutes: 30,
            cooldown_minutes: 60,
            updated_by_user_id: OP_ID,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            rule_key: "auth.credential_stuffing",
            display_name: "Credential stuffing burst",
            description: "Elevated failed logins.",
            domain: "auth",
            mode: "off",
            weight: 40,
            window_minutes: 15,
            threshold_count: 12,
            containment_action: "pow_step_up",
            containment_ttl_minutes: 30,
            cooldown_minutes: 60,
            updated_by_user_id: OP_ID,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: unknown) => Promise<unknown>) => fn({}),
    );

    const primed = await getCachedSentinelRuleConfig(
      "auth.credential_stuffing",
      dbEnv,
    );
    expect(primed?.mode).toBe("shadow");

    const disableRes = await sentinelRulesPatch(
      new Request("https://gateward.dev/api/operator/sentinel/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleKey: "auth.credential_stuffing",
          mode: "off",
        }),
      }),
    );
    expect(disableRes.status).toBe(200);

    const refreshed = await getCachedSentinelRuleConfig(
      "auth.credential_stuffing",
      dbEnv,
    );
    expect(refreshed?.mode).toBe("off");

    // Triage containment lifts active containment and writes governance audit event
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: CONT_ID,
            target_type: "ip_hash",
            target_id: "hash_999",
            action_type: "pow_step_up",
            rule_key: "auth.credential_stuffing",
            state: "active",
            risk_score: 82,
            reason_code: "THRESHOLD_BREACHED",
            metadata_json: {},
            starts_at: new Date(),
            expires_at: new Date(Date.now() + 1800_000),
            lifted_at: null,
            lifted_by_user_id: null,
            lift_reason: null,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: CONT_ID,
            target_type: "ip_hash",
            target_id: "hash_999",
            action_type: "pow_step_up",
            rule_key: "auth.credential_stuffing",
            state: "lifted",
            risk_score: 82,
            reason_code: "THRESHOLD_BREACHED",
            metadata_json: {},
            starts_at: new Date(),
            expires_at: new Date(Date.now() + 1800_000),
            lifted_at: new Date(),
            lifted_by_user_id: OP_ID,
            lift_reason: "Marked false positive by operator",
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: unknown) => Promise<unknown>) => fn({}),
    );

    const triageRes = await sentinelTriagePost(
      new Request(
        `https://gateward.dev/api/operator/sentinel/containments/${CONT_ID}/triage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "false_positive" }),
        },
      ),
      { params: Promise.resolve({ id: CONT_ID }) },
    );
    expect(triageRes.status).toBe(200);
    const triageJson = (await triageRes.json()) as {
      ok: boolean;
      containment: { state: string };
    };
    expect(triageJson.ok).toBe(true);
    expect(triageJson.containment.state).toBe("lifted");
  });
});
