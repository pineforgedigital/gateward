import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { formatRelativeDuration } from "@/lib/operator/format";
import {
  operatorBulkTakedownSchema,
  operatorOrgPortalSchema,
  operatorOrgsQuerySchema,
  operatorQueuesQuerySchema,
  operatorResourceExpirySchema,
  operatorResourcesQuerySchema,
  operatorRetryDeadLetterSchema,
} from "@/lib/operator/validation";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  runReaperSweepMock: vi.fn(),
  runWebhookDispatchBatchMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: mocks.insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/jobs/handlers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/jobs/handlers")>();
  return {
    ...actual,
    runReaperSweep: mocks.runReaperSweepMock,
    runWebhookDispatchBatch: mocks.runWebhookDispatchBatchMock,
  };
});

import { GET as orgsGet } from "@/app/api/operator/orgs/route";
import { GET as queuesGet } from "@/app/api/operator/queues/route";
import { POST as bulkTakedownPost } from "@/app/api/operator/resources/bulk-takedown/route";
import { GET as resourcesGet } from "@/app/api/operator/resources/route";
import * as sessionModule from "@/lib/auth/session";
import * as rateLimitModule from "@/lib/security/rate-limit";
import {
  getOperatorQueuesData,
  listOperatorOrgs,
  listOperatorResources,
  retryOperatorDeadLetterJobs,
  retryOperatorJob,
  toggleOperatorOrgPortal,
  triggerOperatorReaperSweep,
  triggerOperatorWebhookDispatch,
  updateOperatorResourceExpiry,
} from "@/lib/operator/phase2-service";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";
const OPERATOR_UUID = "99999999-9999-4999-8999-999999999999";

function makeSession(overrides?: {
  email?: string;
  emailVerifiedAt?: string | null;
}): AuthenticatedSession {
  return {
    sessionId: "sess-p2",
    user: {
      id: OPERATOR_UUID,
      email: overrides?.email ?? "ops@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: "team",
      emailVerifiedAt:
        overrides?.emailVerifiedAt === undefined
          ? "2026-11-30T10:00:00.000Z"
          : overrides.emailVerifiedAt,
      createdAt: "2026-11-30T09:00:00.000Z",
    },
  };
}

describe("Operator Phase 2 validation schemas", () => {
  it("parses resource query parameters and boolean unpurged_only flag", () => {
    expect(operatorResourcesQuerySchema.parse({})).toEqual({
      kind: "transfer",
      status: "all",
      q: "",
      unpurged_only: false,
      limit: 25,
      offset: 0,
    });

    expect(
      operatorResourcesQuerySchema.parse({
        kind: "room",
        status: "expired",
        q: "alice@example.com",
        unpurged_only: "true",
        limit: "50",
        offset: "25",
      }),
    ).toEqual({
      kind: "room",
      status: "expired",
      q: "alice@example.com",
      unpurged_only: true,
      limit: 50,
      offset: 25,
    });
  });

  it("deduplicates bulk takedown IDs, enforces max 50, and redacts #fragment keys", () => {
    const parsed = operatorBulkTakedownSchema.parse({
      target_kind: "transfer",
      target_ids: [SAMPLE_UUID_1, SAMPLE_UUID_2, SAMPLE_UUID_1],
      reason: "Confirmed abuse https://gateward.dev/d/abc#secretKey999",
    });

    expect(parsed.target_ids).toEqual([SAMPLE_UUID_1, SAMPLE_UUID_2]);
    expect(parsed.reason).toContain("#[fragment-redacted]");
    expect(parsed.reason).not.toContain("secretKey999");

    const fiftyOne = Array.from({ length: 51 }, (_, i) => {
      const tail = String(i + 1).padStart(12, "0");
      return `11111111-1111-4111-8111-${tail}`;
    });
    expect(() =>
      operatorBulkTakedownSchema.parse({
        target_kind: "dropbox",
        target_ids: fiftyOne,
        reason: "Too many targets",
      }),
    ).toThrow();
  });

  it("validates resource expiry updates and extend_hours requirement", () => {
    expect(() =>
      operatorResourceExpirySchema.parse({
        target_kind: "transfer",
        target_id: SAMPLE_UUID_1,
        action: "extend",
        reason: "Missing hours",
      }),
    ).toThrow();

    const okExtend = operatorResourceExpirySchema.parse({
      target_kind: "dropbox",
      target_id: SAMPLE_UUID_1,
      action: "extend",
      extend_hours: "72",
      reason: "Support ticket #123",
    });
    expect(okExtend.extend_hours).toBe(72);

    expect(() =>
      operatorResourceExpirySchema.parse({
        target_kind: "room",
        target_id: SAMPLE_UUID_1,
        action: "extend",
        extend_hours: 721,
        reason: "Exceeds 30d",
      }),
    ).toThrow();
  });

  it("validates queues, retry-dead-letter, and orgs schemas", () => {
    expect(
      operatorQueuesQuerySchema.parse({
        status: "dead_letter",
        job_type: "email.send",
      }),
    ).toEqual({
      status: "dead_letter",
      job_type: "email.send",
      limit: 25,
      offset: 0,
    });

    expect(() =>
      operatorQueuesQuerySchema.parse({ job_type: "unknown.job" }),
    ).toThrow();

    expect(
      operatorRetryDeadLetterSchema.parse({ job_type: "reminder.send" }),
    ).toEqual({ job_type: "reminder.send" });

    expect(operatorOrgsQuerySchema.parse({ q: "Acme" })).toEqual({
      q: "Acme",
      limit: 25,
      offset: 0,
    });

    const portalParsed = operatorOrgPortalSchema.parse({
      portal_enabled: false,
      reason: "Disabled portal https://gateward.dev/u/abc#leakKey",
    });
    expect(portalParsed.portal_enabled).toBe(false);
    expect(portalParsed.reason).not.toContain("leakKey");
  });
});

describe("formatRelativeDuration", () => {
  it("formats deterministic UTC relative timestamps", () => {
    const ref = "2026-12-02T12:00:00.000Z";
    expect(formatRelativeDuration(null, ref)).toBe("Never");
    expect(formatRelativeDuration("2026-12-02T11:59:57.000Z", ref)).toBe(
      "just now",
    );
    expect(formatRelativeDuration("2026-12-02T11:55:00.000Z", ref)).toBe(
      "5m ago",
    );
    expect(formatRelativeDuration("2026-12-02T09:00:00.000Z", ref)).toBe(
      "3h ago",
    );
    expect(formatRelativeDuration("2026-11-29T12:00:00.000Z", ref)).toBe(
      "3d ago",
    );
  });
});

describe("Operator Phase 2 authorization (404 uniformity)", () => {
  it("rejects Bearer API keys with 404 on Phase 2 operator routes", async () => {
    const bearerHeaders = { Authorization: "Bearer gw_live_testtoken12345" };

    const resResources = await resourcesGet(
      new Request("http://localhost:3000/api/operator/resources", {
        headers: bearerHeaders,
      }),
    );
    expect(resResources.status).toBe(404);

    const resQueues = await queuesGet(
      new Request("http://localhost:3000/api/operator/queues", {
        headers: bearerHeaders,
      }),
    );
    expect(resQueues.status).toBe(404);

    const resOrgs = await orgsGet(
      new Request("http://localhost:3000/api/operator/orgs", {
        headers: bearerHeaders,
      }),
    );
    expect(resOrgs.status).toBe(404);
  });

  it("returns 404 for non-operators and unverified sessions", async () => {
    const env = { OPERATOR_EMAILS: "ops@gateward.dev" };
    const nonOp = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/orgs"),
      env,
      async () => makeSession({ email: "member@gateward.dev" }),
    );
    expect(nonOp.ok).toBe(false);
    if (!nonOp.ok) expect(nonOp.response.status).toBe(404);

    const unverified = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/queues"),
      env,
      async () => makeSession({ emailVerifiedAt: null }),
    );
    expect(unverified.ok).toBe(false);
    if (!unverified.ok) expect(unverified.response.status).toBe(404);
  });
});

describe("Operator Phase 2 service functions (metadata-only & audited)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.insertGovernanceAuditEventMock.mockResolvedValue(undefined);
    mocks.withTransactionMock.mockImplementation(
      async (fn: (client: { query: typeof mocks.queryMock }) => unknown) =>
        fn({ query: mocks.queryMock }),
    );
  });

  it("lists metadata-only transfers without selecting ciphertext columns", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: SAMPLE_UUID_1,
          status: "active",
          owner_email: "sender@example.com",
          organization_name: "Acme LLP",
          total_size_bytes: "2048",
          item_count: 2,
          has_byos_storage: false,
          storage_purged_at: null,
          open_report_count: 1,
          expires_at: new Date("2026-12-03T12:00:00.000Z"),
          created_at: new Date("2026-12-02T12:00:00.000Z"),
          total_count: 1,
        },
      ],
    });

    const result = await listOperatorResources({ kind: "transfer" });
    expect(result.total).toBe(1);
    expect(result.resources[0]?.id).toBe(SAMPLE_UUID_1);
    expect(result.resources[0]?.total_size_bytes).toBe(2048);

    const sql = String(mocks.queryMock.mock.calls[0]?.[0] ?? "");
    expect(sql).not.toContain("encrypted_metadata");
    expect(sql).not.toContain("server_key_share");
    expect(sql).not.toContain("reminder_email");
  });

  it("rejects extending a burned transfer and caps extensions at 30 days", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: SAMPLE_UUID_1,
          status: "burned",
          expires_at: new Date("2026-12-03T00:00:00.000Z"),
          storage_purged_at: null,
        },
      ],
    });

    await expect(
      updateOperatorResourceExpiry({
        targetKind: "transfer",
        targetId: SAMPLE_UUID_1,
        action: "extend",
        extendHours: 24,
        reason: "Support request",
        operatorUserId: OPERATOR_UUID,
        ipHash: "iphash",
      }),
    ).rejects.toMatchObject({ status: 409 });

    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: SAMPLE_UUID_1,
          status: "expired",
          expires_at: new Date(),
          storage_purged_at: null,
        },
      ],
    });
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          status: "active",
          expires_at: new Date(Date.now() + 30 * 86_400_000),
        },
      ],
    });

    const updated = await updateOperatorResourceExpiry({
      targetKind: "transfer",
      targetId: SAMPLE_UUID_1,
      action: "extend",
      extendHours: 720,
      reason: "Restore access",
      operatorUserId: OPERATOR_UUID,
      ipHash: "iphash",
    });
    expect(updated.status).toBe("active");
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "operator.resource_expiry_updated",
        targetId: SAMPLE_UUID_1,
      }),
    );
  });

  it("redacts email.send job payloads and strips webhook secrets/payloads in queues summary", async () => {
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            pending: 1,
            running: 0,
            failed: 1,
            dead_letter: 1,
            completed_24h: 4,
            last_completed_at: new Date("2026-12-02T11:55:00.000Z"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: SAMPLE_UUID_1,
            job_type: "email.send",
            status: "dead_letter",
            payload_json: { to: "secret-recipient@example.com", html: "<p>hi</p>" },
            attempts: 5,
            max_attempts: 5,
            run_at: new Date("2026-12-02T11:00:00.000Z"),
            locked_by: null,
            last_error: "SMTP timeout",
            created_at: new Date("2026-12-02T10:00:00.000Z"),
            completed_at: null,
            total_count: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: SAMPLE_UUID_2,
            webhook_id: SAMPLE_UUID_1,
            event_type: "transfer.created",
            status: "failed",
            attempt_count: 2,
            last_status_code: 500,
            last_error: "HTTP 500",
            next_attempt_at: new Date("2026-12-02T12:05:00.000Z"),
            created_at: new Date("2026-12-02T11:50:00.000Z"),
          },
        ],
      });

    const data = await getOperatorQueuesData({});
    expect(data.jobs[0]?.payload).toEqual({ redacted: true });
    expect(data.failed_webhook_deliveries[0]?.last_status_code).toBe(500);
    const webhookSql = String(mocks.queryMock.mock.calls[2]?.[0] ?? "");
    expect(webhookSql).not.toContain("payload_json");
    expect(webhookSql).not.toContain("secret_ciphertext");
  });

  it("retries single and bulk dead-letter jobs and triggers reaper/webhooks with governance audit", async () => {
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: SAMPLE_UUID_1,
            job_type: "reminder.send",
            status: "dead_letter",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: SAMPLE_UUID_1,
            job_type: "reminder.send",
            status: "pending",
            attempts: 0,
            run_at: new Date("2026-12-02T12:00:00.000Z"),
          },
        ],
      });
    const retried = await retryOperatorJob({
      jobId: SAMPLE_UUID_1,
      operatorUserId: OPERATOR_UUID,
      ipHash: "iphash",
    });
    expect(retried.status).toBe("pending");

    mocks.queryMock.mockResolvedValueOnce({
      rowCount: 3,
      rows: [{ id: SAMPLE_UUID_1 }, { id: SAMPLE_UUID_2 }],
    });
    const bulk = await retryOperatorDeadLetterJobs({
      jobType: "webhooks.dispatch",
      operatorUserId: OPERATOR_UUID,
      ipHash: "iphash",
    });
    expect(bulk.retried_count).toBe(3);

    mocks.runReaperSweepMock.mockResolvedValueOnce({
      ok: true,
      purged_count: 2,
      pending_orphans_purged: 1,
      expired_purged: 1,
      burned_purged: 0,
      failed_count: 0,
      otps_purged: 4,
      rate_limits_purged: 10,
    });
    const reaper = await triggerOperatorReaperSweep({
      operatorUserId: OPERATOR_UUID,
      ipHash: "iphash",
    });
    expect(reaper.purged_count).toBe(2);

    mocks.runWebhookDispatchBatchMock.mockResolvedValueOnce({
      ok: true,
      claimed: 2,
      delivered: 2,
      failed: 0,
      dead_letter: 0,
    });
    const webhooks = await triggerOperatorWebhookDispatch({
      operatorUserId: OPERATOR_UUID,
      ipHash: "iphash",
    });
    expect(webhooks.delivered).toBe(2);
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledTimes(4);
  });

  it("lists organizations and toggles Firm Portal state with audit trail", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: SAMPLE_UUID_1,
          name: "Pineforge Legal",
          slug: "pineforge-legal",
          owner_email: "owner@pineforge.digital",
          active_member_count: 4,
          pending_member_count: 1,
          portal_enabled: true,
          portal_slug: "pineforge-legal",
          has_byos_enabled: true,
          verified_custom_domains: ["drop.pineforge.digital"],
          active_dropbox_count: 3,
          active_room_count: 2,
          active_storage_bytes: "1048576",
          created_at: new Date("2026-11-01T00:00:00.000Z"),
          total_count: 1,
        },
      ],
    });

    const orgList = await listOperatorOrgs({ q: "pineforge" });
    expect(orgList.orgs[0]?.verified_custom_domains).toEqual([
      "drop.pineforge.digital",
    ]);

    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: SAMPLE_UUID_1,
            name: "Pineforge Legal",
            portal_enabled: true,
            portal_slug: "pineforge-legal",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: SAMPLE_UUID_1,
            name: "Pineforge Legal",
            portal_enabled: false,
            portal_slug: "pineforge-legal",
          },
        ],
      });

    const toggled = await toggleOperatorOrgPortal({
      orgId: SAMPLE_UUID_1,
      portalEnabled: false,
      reason: "Customer escalation",
      operatorUserId: OPERATOR_UUID,
      ipHash: "iphash",
    });
    expect(toggled.portal_enabled).toBe(false);
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scopeType: "org",
        scopeId: SAMPLE_UUID_1,
        eventType: "operator.org_portal_toggled",
      }),
    );

    // Rejects retrying a dead-letter periodic job with 409 when an active job already exists
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [{ id: SAMPLE_UUID_1, job_type: "sentinel.sweep", status: "dead_letter" }],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: SAMPLE_UUID_2 }],
      });

    await expect(
      retryOperatorJob({
        jobId: SAMPLE_UUID_1,
        operatorUserId: OPERATOR_UUID,
        ipHash: "iphash",
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("requires operator step-up even for single-target bulk takedown requests", async () => {
    const prevOps = process.env.OPERATOR_EMAILS;
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    const sessionSpy = vi
      .spyOn(sessionModule, "getCurrentSession")
      .mockResolvedValue({
        ...makeSession(),
        operatorUnlockedUntil: new Date(Date.now() + 30 * 60_000).toISOString(),
        operatorStepUpUntil: null,
      });
    const rlSpy = vi
      .spyOn(rateLimitModule, "enforceUserRateLimit")
      .mockResolvedValue(null);

    try {
      const res = await bulkTakedownPost(
        new Request("http://localhost:3000/api/operator/resources/bulk-takedown", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target_kind: "transfer",
            target_ids: [SAMPLE_UUID_1],
            reason: "Single target step-up bypass check",
          }),
        }),
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe("STEP_UP_REQUIRED");
    } finally {
      sessionSpy.mockRestore();
      rlSpy.mockRestore();
      if (prevOps === undefined) {
        delete process.env.OPERATOR_EMAILS;
      } else {
        process.env.OPERATOR_EMAILS = prevOps;
      }
    }
  });
});
