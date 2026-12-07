import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  verifyAuthVerifierMock: vi.fn(),
  emitSentinelSignalMock: vi.fn().mockResolvedValue(undefined),
  checkActiveSentinelContainmentMock: vi.fn().mockResolvedValue(null),
  enforcePowMock: vi.fn().mockResolvedValue(null),
  enforceIpRateLimitMock: vi.fn().mockResolvedValue(null),
  enforceUserRateLimitMock: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    query: mocks.queryMock,
    withTransaction: mocks.withTransactionMock,
  };
});

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getCurrentSession: mocks.getCurrentSessionMock,
  };
});

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: mocks.insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return {
    ...actual,
    verifyAuthVerifier: mocks.verifyAuthVerifierMock,
  };
});

vi.mock("@/lib/security/pow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/security/pow")>();
  return {
    ...actual,
    enforcePow: mocks.enforcePowMock,
  };
});

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceIpRateLimit: mocks.enforceIpRateLimitMock,
    enforceUserRateLimit: mocks.enforceUserRateLimitMock,
  };
});

vi.mock("@/lib/sentinel/runtime", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/sentinel/runtime")>();
  return {
    ...actual,
    emitSentinelSignal: mocks.emitSentinelSignalMock,
    checkActiveSentinelContainment: mocks.checkActiveSentinelContainmentMock,
  };
});

import { POST as abuseReportPost } from "@/app/api/abuse/report/route";
import { POST as blocklistPost } from "@/app/api/operator/blocklist/route";
import { POST as sandboxExitPost } from "@/app/api/operator/sandbox/exit/route";
import { POST as containmentTriagePost } from "@/app/api/operator/sentinel/containments/[id]/triage/route";
import { PATCH as settingsPatch } from "@/app/api/operator/settings/route";
import { POST as takedownPost } from "@/app/api/operator/takedown/route";
import { POST as planOverridePost } from "@/app/api/operator/users/[id]/plan-override/route";
import { POST as suspendPost } from "@/app/api/operator/users/[id]/suspend/route";
import { POST as verifyEmailPost } from "@/app/api/operator/users/[id]/verify-email/route";
import { POST as contactDropInitPost } from "@/app/api/transfers/contact-drop/init/route";
import { POST as revealPost } from "@/app/api/transfers/[id]/reveal/route";
import { resolveOperatorRequestContext } from "@/lib/operator/auth";
import { addOperatorBlocklistEntry } from "@/lib/operator/blocklist";
import { suspendOperatorUser } from "@/lib/operator/service";
import {
  getOperatorStepUpStatus,
  getOperatorUnlockStatus,
  verifyOperatorConsoleUnlock,
  verifyOperatorStepUp,
} from "@/lib/operator/step-up";
import { RATE_LIMITS } from "@/lib/security/rate-limit";
import { rollupSentinelBaselines } from "@/lib/sentinel/baselines";
import { applyTimeBoxedContainmentAtomic } from "@/lib/sentinel/repository";

const OP_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const TARGET_ID = "33333333-3333-4333-8333-333333333333";

function makeOperatorSession(options?: {
  stepUp?: boolean;
}): AuthenticatedSession {
  const future = new Date(Date.now() + 15 * 60_000).toISOString();
  return {
    sessionId: "sess-op-hardening",
    user: {
      id: OP_ID,
      email: "ops@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: "team",
      emailVerifiedAt: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    operatorUnlockedUntil: future,
    operatorStepUpUntil: options?.stepUp ? future : null,
  };
}

describe("Gateward Sentinel & Operator Security Hardening (0043)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    mocks.queryMock.mockResolvedValue({ rows: [] });
    mocks.enforcePowMock.mockResolvedValue(null);
    mocks.enforceIpRateLimitMock.mockResolvedValue(null);
    mocks.enforceUserRateLimitMock.mockResolvedValue(null);
    mocks.checkActiveSentinelContainmentMock.mockResolvedValue(null);
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: false }),
    );
  });

  it("Gap 1: expires elapsed active containments inside atomic lock before inserting", async () => {
    const executedSql: string[] = [];
    const createdRow = {
      id: TARGET_ID,
      target_type: "ip_hash",
      target_id: "h1",
      action_type: "pow_step_up",
      rule_key: "auth.credential_stuffing",
      state: "active",
      risk_score: 85,
      reason_code: "THRESHOLD_BREACHED",
      metadata_json: {},
      starts_at: new Date(),
      expires_at: new Date(Date.now() + 1_800_000),
      lifted_at: null,
      lifted_by_user_id: null,
      lift_reason: null,
      created_at: new Date(),
      updated_at: new Date(),
    };

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: (sql: string) => Promise<unknown> }) => Promise<unknown>) => {
        const clientQuery = vi.fn(async (sql: string) => {
          executedSql.push(sql);
          if (sql.includes("COUNT(*)::int")) return { rows: [{ count: 0 }] };
          if (sql.includes("INSERT INTO sentinel_containments")) {
            return { rows: [createdRow] };
          }
          return { rows: [] };
        });
        return fn({ query: clientQuery });
      },
    );

    const res = await applyTimeBoxedContainmentAtomic({
      targetType: "ip_hash",
      targetId: "h1",
      actionType: "pow_step_up",
      ruleKey: "auth.credential_stuffing",
      ttlMinutes: 30,
      riskScore: 85,
      reasonCode: "THRESHOLD_BREACHED",
      maxActiveGlobal: 25,
    });

    expect(res.outcome).toBe("created");
    const expireIdx = executedSql.findIndex(
      (s) => s.includes("UPDATE sentinel_containments") && s.includes("SET state = 'expired'"),
    );
    const insertIdx = executedSql.findIndex((s) =>
      s.includes("INSERT INTO sentinel_containments"),
    );
    expect(expireIdx).toBeGreaterThan(-1);
    expect(insertIdx).toBeGreaterThan(expireIdx);
  });

  it("Gap 2: deduplicates abuse.report_cluster telemetry for repeat reporter IP hashes", async () => {
    mocks.queryMock
      // blocklist lookup
      .mockResolvedValueOnce({ rows: [] })
      // insert abuse_reports
      .mockResolvedValueOnce({ rows: [{ id: "44444444-4444-4444-8444-444444444444" }] })
      // prior reporter check -> already reported in last 60m
      .mockResolvedValueOnce({ rows: [{ exists: 1 }] });

    const req = new Request("http://localhost:3000/api/abuse/report", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.10",
      },
      body: JSON.stringify({
        target_kind: "transfer",
        target_id: TARGET_ID,
        category: "phishing",
        reason: "Duplicate abuse report test",
      }),
    });

    const res = await abuseReportPost(req);
    expect(res.status).toBe(202);
    expect(mocks.emitSentinelSignalMock).not.toHaveBeenCalled();
  });

  it("Gap 3: enforces tight operatorAuth rate limit, separates WebAuthn challenge kinds, and audits failures", async () => {
    expect(RATE_LIMITS.operatorAuth.maxRequests).toBeLessThanOrEqual(10);
    expect(RATE_LIMITS.operatorAuth.windowSeconds).toBeGreaterThanOrEqual(900);

    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [{ kdf_salt: Buffer.alloc(16, 1), password_verifier_hash: "h" }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "cred-1", transports: ["internal"] }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "chal-unlock-1" }] });

    const unlockStatus = await getOperatorUnlockStatus(makeOperatorSession(), true);
    expect(unlockStatus.passkey_challenge_id).toBe("chal-unlock-1");
    expect(mocks.queryMock.mock.calls[2]?.[1]).toContain("operator_unlock");

    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [{ kdf_salt: Buffer.alloc(16, 1), password_verifier_hash: "h" }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "cred-1", transports: ["internal"] }],
      })
      .mockResolvedValueOnce({ rows: [{ id: "chal-stepup-1" }] });

    const stepUpStatus = await getOperatorStepUpStatus(makeOperatorSession(), true);
    expect(stepUpStatus.passkey_challenge_id).toBe("chal-stepup-1");
    expect(mocks.queryMock.mock.calls[5]?.[1]).toContain("operator_step_up");

    // Failed unlock password records operator.unlock_failed
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [] }) // no passkeys
      .mockResolvedValueOnce({ rows: [{ password_verifier_hash: "hash" }] });
    mocks.verifyAuthVerifierMock.mockResolvedValueOnce(false);
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof mocks.queryMock }) => Promise<unknown>) =>
        fn({ query: mocks.queryMock }),
    );

    await expect(
      verifyOperatorConsoleUnlock({
        session: makeOperatorSession(),
        input: { mode: "password", passwordVerifier: "wrong" },
        ipHash: "iphash1",
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: "operator.unlock_failed" }),
    );

    // Failed step-up records operator.step_up_failed
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [] }) // no passkeys
      .mockResolvedValueOnce({ rows: [{ password_verifier_hash: "hash" }] });
    mocks.verifyAuthVerifierMock.mockResolvedValueOnce(false);
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof mocks.queryMock }) => Promise<unknown>) =>
        fn({ query: mocks.queryMock }),
    );

    await expect(
      verifyOperatorStepUp({
        session: makeOperatorSession(),
        input: { mode: "password", passwordVerifier: "wrong" },
        ipHash: "iphash1",
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: "operator.step_up_failed" }),
    );
  });

  it("Gap 4: safely handles malformed percent-encoded gw_session cookies without URIError", async () => {
    const req = new Request("http://localhost:3000/api/system/status", {
      headers: {
        Cookie: "gw_session=%E0%A4%A",
      },
    });
    const ctx = await resolveOperatorRequestContext(req, {
      OPERATOR_EMAILS: "ops@gateward.dev",
    });
    expect(ctx).toEqual({
      isVerifiedOperator: false,
      sessionId: null,
      userId: null,
      sandbox: null,
    });
  });

  it("Gap 5: requires step-up on sensitive operator mutations, protects operator domains, and rate-limits sandbox/exit", async () => {
    const ctx = { params: Promise.resolve({ id: USER_ID }) };

    const resTakedown = await takedownPost(
      new Request("http://localhost:3000/api/operator/takedown", {
        method: "POST",
        body: JSON.stringify({
          target_kind: "transfer",
          target_id: TARGET_ID,
          reason: "Phishing",
        }),
      }),
    );
    expect(resTakedown.status).toBe(403);
    expect((await resTakedown.json()).code).toBe("STEP_UP_REQUIRED");

    const resBlocklist = await blocklistPost(
      new Request("http://localhost:3000/api/operator/blocklist", {
        method: "POST",
        body: JSON.stringify({
          kind: "email_domain",
          domain: "evil.example",
          reason: "Spam",
        }),
      }),
    );
    expect(resBlocklist.status).toBe(403);
    expect((await resBlocklist.json()).code).toBe("STEP_UP_REQUIRED");

    const resSuspend = await suspendPost(
      new Request(`http://localhost:3000/api/operator/users/${USER_ID}/suspend`, {
        method: "POST",
        body: JSON.stringify({ reason: "Abuse" }),
      }),
      ctx,
    );
    expect(resSuspend.status).toBe(403);
    expect((await resSuspend.json()).code).toBe("STEP_UP_REQUIRED");

    const resOverride = await planOverridePost(
      new Request(
        `http://localhost:3000/api/operator/users/${USER_ID}/plan-override`,
        {
          method: "POST",
          body: JSON.stringify({ tier: "team" }),
        },
      ),
      ctx,
    );
    expect(resOverride.status).toBe(403);
    expect((await resOverride.json()).code).toBe("STEP_UP_REQUIRED");

    const resVerifyEmail = await verifyEmailPost(
      new Request(
        `http://localhost:3000/api/operator/users/${USER_ID}/verify-email`,
        { method: "POST" },
      ),
      ctx,
    );
    expect(resVerifyEmail.status).toBe(403);
    expect((await resVerifyEmail.json()).code).toBe("STEP_UP_REQUIRED");

    const resPauseSignups = await settingsPatch(
      new Request("http://localhost:3000/api/operator/settings", {
        method: "PATCH",
        body: JSON.stringify({ signups_paused: true }),
      }),
    );
    expect(resPauseSignups.status).toBe(403);
    expect((await resPauseSignups.json()).code).toBe("STEP_UP_REQUIRED");

    const resTriageFp = await containmentTriagePost(
      new Request(
        `http://localhost:3000/api/operator/sentinel/containments/${TARGET_ID}/triage`,
        {
          method: "POST",
          body: JSON.stringify({ action: "false_positive" }),
        },
      ),
      { params: Promise.resolve({ id: TARGET_ID }) },
    );
    expect(resTriageFp.status).toBe(403);
    expect((await resTriageFp.json()).code).toBe("STEP_UP_REQUIRED");

    // Rejects blocklisting an operator email domain
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof mocks.queryMock }) => Promise<unknown>) =>
        fn({ query: mocks.queryMock }),
    );
    await expect(
      addOperatorBlocklistEntry({
        input: {
          kind: "email_domain",
          domain: "gateward.dev",
          reason: "Should be blocked",
        },
        operatorUserId: OP_ID,
        ipHash: "iphash",
      }),
    ).rejects.toMatchObject({ status: 403 });

    // sandbox/exit enforces rate limit
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: typeof mocks.queryMock }) => Promise<unknown>) => {
        const q = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] });
        return fn({ query: q });
      },
    );
    const exitRes = await sandboxExitPost(
      new Request("http://localhost:3000/api/operator/sandbox/exit", {
        method: "POST",
        headers: { Accept: "application/json" },
      }),
    );
    expect(exitRes.status).toBe(200);
    expect(mocks.enforceUserRateLimitMock).toHaveBeenCalledWith(
      OP_ID,
      RATE_LIMITS.operatorAction,
    );
  });

  it("Gap 6: revokes active api_keys when suspending a user", async () => {
    const txQueries: string[] = [];
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (c: { query: (s: string) => Promise<unknown> }) => Promise<unknown>) => {
        const q = vi.fn(async (sql: string) => {
          txQueries.push(sql);
          if (sql.includes("FROM users")) {
            return { rows: [{ id: USER_ID, email: "user@example.com" }] };
          }
          if (sql.includes("UPDATE users")) {
            return {
              rows: [
                {
                  id: USER_ID,
                  suspended_at: new Date(),
                  suspended_reason: "Policy abuse",
                },
              ],
            };
          }
          return { rowCount: 2, rows: [] };
        });
        return fn({ query: q });
      },
    );

    await suspendOperatorUser({
      targetUserId: USER_ID,
      reason: "Policy abuse",
      operatorUserId: OP_ID,
      ipHash: "iphash",
    });

    expect(
      txQueries.some(
        (s) => s.includes("UPDATE api_keys") && s.includes("SET revoked_at = NOW()"),
      ),
    ).toBe(true);
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "operator.user_suspended",
        metadata: expect.objectContaining({ api_keys_revoked: 2 }),
      }),
    );
  });

  it("Gap 7: enforces containment on contact-drop/init and operator blindness on reveal", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeOperatorSession({ stepUp: false }),
    );
    mocks.checkActiveSentinelContainmentMock.mockResolvedValueOnce({
      containment: {
        id: TARGET_ID,
        targetType: "user",
        targetId: USER_ID,
        actionType: "link_creation_pause",
        ruleKey: "transfer.velocity_spike",
        state: "active",
        riskScore: 85,
        reasonCode: "THRESHOLD_BREACHED",
        metadata: {},
        startsAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        liftedAt: null,
        liftedByUserId: null,
        liftReason: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      retryAfterSeconds: 60,
    });

    const cdRes = await contactDropInitPost(
      new Request("http://localhost:3000/api/transfers/contact-drop/init", {
        method: "POST",
      }),
    );
    expect(cdRes.status).toBe(429);
    expect((await cdRes.json()).code).toBe("SENTINEL_LINK_CREATION_PAUSED");

    // Reveal passes operator blindness actor when request carries verified operator session
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          session_id: "sess-op-1",
          user_id: OP_ID,
          email: "ops@gateward.dev",
          email_verified_at: new Date(),
          suspended_at: null,
          draft_settings_json: null,
          preview_plan_tier: null,
          sandbox_expires_at: null,
        },
      ],
    });
    mocks.withTransactionMock.mockResolvedValueOnce({ kind: "unavailable" });
    const revRes = await revealPost(
      new Request(`http://localhost:3000/api/transfers/${TARGET_ID}/reveal`, {
        method: "POST",
        headers: { Cookie: "gw_session=valid_op_session_token_12345" },
      }),
      { params: Promise.resolve({ id: TARGET_ID }) },
    );
    expect(revRes.status).toBe(410);
    expect(mocks.checkActiveSentinelContainmentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { isVerifiedOperator: true },
      }),
    );
  });

  it("Gap 9: uses safe CASE UUID matching in rollupSentinelBaselines and keeps migration 0043 synced with schema.sql", async () => {
    mocks.queryMock.mockResolvedValueOnce({ rows: [] });
    await rollupSentinelBaselines();
    const sql = String(mocks.queryMock.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("CASE");
    expect(sql).toContain("THEN b.scope_key::uuid");

    const migration0043 = fs.readFileSync(
      path.join(process.cwd(), "migrations", "0043_sentinel_security_hardening.sql"),
      "utf8",
    );
    const schemaSql = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "db", "schema.sql"),
      "utf8",
    );
    for (const token of [
      "operator_unlock",
      "operator_step_up",
      "operator.unlock_failed",
      "operator.step_up_failed",
      "idx_abuse_reports_target_reporter_created",
      "idx_sentinel_telemetry_buckets_scope_window",
    ]) {
      expect(migration0043).toContain(token);
      expect(schemaSql).toContain(token);
    }
  });
});
