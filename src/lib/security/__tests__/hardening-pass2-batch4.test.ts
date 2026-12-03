import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeBase64Url } from "@/lib/crypto";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  dispatchBackgroundJobHandlerMock: vi.fn(),
  enforceIpRateLimitMock: vi.fn(),
  enforcePowMock: vi.fn(),
  loadExchangeRoomMock: vi.fn(),
  burnAndPurgeRoomMock: vi.fn(),
  verifyAuthVerifierMock: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    query: mocks.queryMock,
    withTransaction: mocks.withTransactionMock,
  };
});

vi.mock("@/lib/jobs/handlers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/jobs/handlers")>();
  return {
    ...actual,
    dispatchBackgroundJobHandler: mocks.dispatchBackgroundJobHandlerMock,
  };
});

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceIpRateLimit: mocks.enforceIpRateLimitMock,
  };
});

vi.mock("@/lib/security/pow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/security/pow")>();
  return {
    ...actual,
    enforcePow: mocks.enforcePowMock,
  };
});

vi.mock("@/lib/rooms/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rooms/auth")>();
  return {
    ...actual,
    loadExchangeRoom: mocks.loadExchangeRoomMock,
    burnAndPurgeRoom: mocks.burnAndPurgeRoomMock,
  };
});

vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return {
    ...actual,
    verifyAuthVerifier: mocks.verifyAuthVerifierMock,
  };
});

import { POST as roomAccessPost } from "@/app/api/rooms/[id]/access/route";
import {
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_GREETING_TIMEOUT_MS,
  SMTP_SOCKET_TIMEOUT_MS,
} from "@/lib/email/mailer";
import {
  fanOutNotifications,
  NOTIFICATION_FANOUT_CONCURRENCY,
} from "@/lib/email/notifications";
import { runWithHostConcurrency } from "@/lib/jobs/handlers";
import { generateWorkerId, processJobBatch } from "@/lib/jobs/worker";
import { resolveOperatorRequestContext } from "@/lib/operator/auth";
import {
  invalidateCustomDomainCache,
  resolveVerifiedCustomDomainOrgId,
} from "@/lib/orgs/domains";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { proxy } from "@/proxy";

describe("Pass 2 Audit Batch 4 — Worker, Proxy, Room Auth & M-1..M-5 Stability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateCustomDomainCache();
  });

  it("generates unique collision-resistant worker IDs even under identical PID (H-2)", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const id = generateWorkerId("daemon");
      expect(id.startsWith(`daemon-${process.pid}-`)).toBe(true);
      ids.add(id);
    }
    expect(ids.size).toBe(50);
  });

  it("refreshes leases across all remaining claimed jobs in a batch during long execution (H-3)", async () => {
    const claimedJobs = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        job_type: "reaper.sweep",
        payload_json: {},
        attempts: 1,
        max_attempts: 5,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        job_type: "webhooks.dispatch",
        payload_json: {},
        attempts: 1,
        max_attempts: 5,
      },
    ];

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const client = {
          query: vi
            .fn()
            .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // expired locks
            .mockResolvedValueOnce({ rows: claimedJobs, rowCount: 2 }) // dueRes
            .mockResolvedValueOnce({ rows: claimedJobs, rowCount: 2 }), // updatedRes
        };
        return fn(client);
      },
    );

    const heartbeatBatches: string[][] = [];
    mocks.queryMock.mockImplementation(
      async (sql: string, params?: readonly unknown[]) => {
        if (sql.includes("SET locked_at = NOW()") && sql.includes("ANY($1::uuid[])")) {
          heartbeatBatches.push([...((params?.[0] as string[]) ?? [])]);
          return { rows: [], rowCount: (params?.[0] as string[] | undefined)?.length ?? 0 };
        }
        return { rows: [{ id: "ok" }], rowCount: 1 };
      },
    );

    mocks.dispatchBackgroundJobHandlerMock.mockImplementation(
      async (jobType: string) => {
        if (jobType === "reaper.sweep") {
          await new Promise((resolve) => setTimeout(resolve, 45));
        } else {
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      },
    );

    const result = await processJobBatch({
      workerId: "daemon-1-test",
      heartbeatIntervalMs: 12,
    });

    expect(result).toEqual({
      claimed: 2,
      completed: 2,
      failed: 0,
      dead_letter: 0,
    });
    expect(heartbeatBatches.length).toBeGreaterThanOrEqual(2);
    expect(heartbeatBatches[0]).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
    expect(heartbeatBatches.some((batch) => batch.length === 1 && batch[0] === "22222222-2222-4222-8222-222222222222")).toBe(true);
  });

  it("avoids unnecessary DB queries in proxy, operator auth, and custom domain snapshot resolution (H-4)", async () => {
    // 1. Operator context skips DB when OPERATOR_EMAILS is unset or cookie token is malformed.
    expect(
      await resolveOperatorRequestContext(
        { headers: { get: () => "gw_session=validlength1234567890" } },
        {},
      ),
    ).toEqual({
      isVerifiedOperator: false,
      sessionId: null,
      userId: null,
      sandbox: null,
    });
    expect(
      await resolveOperatorRequestContext(
        { headers: { get: () => "gw_session=short" } },
        { OPERATOR_EMAILS: "ops@gateward.dev" },
      ),
    ).toEqual({
      isVerifiedOperator: false,
      sessionId: null,
      userId: null,
      sandbox: null,
    });
    expect(mocks.queryMock).not.toHaveBeenCalled();

    // 2. /api/health in proxy skips operator/system_settings DB lookups.
    const healthRes = await proxy(
      new NextRequest("http://localhost:3000/api/health"),
    );
    expect(healthRes.status).toBe(200);
    expect(mocks.queryMock).not.toHaveBeenCalled();

    // 3. Verified custom domains snapshot caches all verified hosts for 30s and rejects invalid/IP hosts with 0 queries.
    const prodEnv = { NEXT_PUBLIC_APP_URL: "https://gateward.dev" };
    expect(await resolveVerifiedCustomDomainOrgId("127.0.0.1", prodEnv)).toBeNull();
    expect(await resolveVerifiedCustomDomainOrgId("198.51.100.4", prodEnv)).toBeNull();
    expect(mocks.queryMock).not.toHaveBeenCalled();

    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ hostname: "vault.acmecpa.com", organization_id: "org-acme" }],
      rowCount: 1,
    });
    const t0 = 1_700_000_000_000;
    expect(
      await resolveVerifiedCustomDomainOrgId("vault.acmecpa.com", prodEnv, {
        nowMs: t0,
      }),
    ).toEqual({ orgId: "org-acme", hostname: "vault.acmecpa.com" });
    // Unknown/spoofed host hits in-memory snapshot with 0 additional DB queries.
    expect(
      await resolveVerifiedCustomDomainOrgId("spoofed1.evil.test", prodEnv, {
        nowMs: t0 + 1000,
      }),
    ).toBeNull();
    expect(
      await resolveVerifiedCustomDomainOrgId("spoofed2.evil.test", prodEnv, {
        nowMs: t0 + 2000,
      }),
    ).toBeNull();
    expect(mocks.queryMock).toHaveBeenCalledTimes(1);
  });

  it("caps per-host concurrency in runWithHostConcurrency without blocking other hosts (H-6)", async () => {
    const activePerHost = new Map<string, number>();
    const maxObservedPerHost = new Map<string, number>();
    let totalActive = 0;
    let maxTotalActive = 0;

    const items = [
      { id: 1, host: "slow.example.com", delayMs: 25 },
      { id: 2, host: "slow.example.com", delayMs: 25 },
      { id: 3, host: "slow.example.com", delayMs: 25 },
      { id: 4, host: "slow.example.com", delayMs: 25 },
      { id: 5, host: "fast.example.org", delayMs: 5 },
      { id: 6, host: "other.example.net", delayMs: 5 },
    ];

    const out = await runWithHostConcurrency(
      items,
      4,
      2,
      (item) => item.host,
      async (item) => {
        totalActive += 1;
        maxTotalActive = Math.max(maxTotalActive, totalActive);
        const hostCount = (activePerHost.get(item.host) ?? 0) + 1;
        activePerHost.set(item.host, hostCount);
        maxObservedPerHost.set(
          item.host,
          Math.max(maxObservedPerHost.get(item.host) ?? 0, hostCount),
        );

        await new Promise((resolve) => setTimeout(resolve, item.delayMs));

        activePerHost.set(item.host, (activePerHost.get(item.host) ?? 1) - 1);
        totalActive -= 1;
        return item.id * 10;
      },
    );

    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
    expect(maxTotalActive).toBeLessThanOrEqual(4);
    expect(maxObservedPerHost.get("slow.example.com")).toBeLessThanOrEqual(2);
  });

  it("verifies access_verifier strictly before room PIN check and lockout (Room Auth)", async () => {
    const roomId = "11111111-1111-4111-8111-111111111111";
    mocks.enforceIpRateLimitMock.mockResolvedValue(null);
    mocks.enforcePowMock.mockResolvedValue(null);
    mocks.loadExchangeRoomMock.mockResolvedValue({
      id: roomId,
      organization_id: null,
      status: "active",
      expires_at: new Date(Date.now() + 60_000),
      pin_required: true,
      pin_verifier_hash: "argon2-pin-hash",
      access_verifier_hash: "argon2-access-hash",
      encrypted_room_meta: Buffer.from("meta"),
      max_items: 10,
      max_total_bytes: "1048576",
      used_bytes: "0",
    });

    // Wrong access_verifier must fail with INVALID_ROOM_KEY before checking PIN or touching pin_failed_attempts.
    mocks.verifyAuthVerifierMock.mockResolvedValueOnce(false);
    const wrongAccessVerifier = encodeBase64Url(new Uint8Array(32).fill(7));
    const wrongPinVerifier = encodeBase64Url(new Uint8Array(32).fill(9));

    const res = await roomAccessPost(
      new Request(`https://gateward.dev/api/rooms/${roomId}/access`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          access_verifier: wrongAccessVerifier,
          pin_auth_verifier: wrongPinVerifier,
        }),
      }),
      { params: Promise.resolve({ id: roomId }) },
    );

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("INVALID_ROOM_KEY");
    expect(mocks.verifyAuthVerifierMock).toHaveBeenCalledTimes(1);
    expect(mocks.verifyAuthVerifierMock).toHaveBeenCalledWith(
      "argon2-access-hash",
      wrongAccessVerifier,
    );
    expect(mocks.withTransactionMock).not.toHaveBeenCalled();
    expect(mocks.burnAndPurgeRoomMock).not.toHaveBeenCalled();
  });

  it("uses 64-bit hashtextextended in checkRateLimit and bounds/isolates notification fan-out (M-4, M-5)", async () => {
    const seenSql: string[] = [];
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const client = {
          query: vi.fn(async (sql: string) => {
            seenSql.push(sql);
            if (sql.includes("FROM rate_limits")) {
              return {
                rows: [{ hit_count: 0, oldest_hit: null, db_now: new Date() }],
                rowCount: 1,
              };
            }
            return { rows: [], rowCount: 1 };
          }),
        };
        return fn(client);
      },
    );

    const decision = await checkRateLimit({
      bucketKey: "reveal:hash-1",
      maxRequests: 10,
      windowSeconds: 60,
    });
    expect(decision.allowed).toBe(true);
    expect(seenSql[0]).toContain("pg_advisory_xact_lock(hashtextextended($1, 0))");

    expect(SMTP_CONNECTION_TIMEOUT_MS).toBe(10_000);
    expect(SMTP_GREETING_TIMEOUT_MS).toBe(10_000);
    expect(SMTP_SOCKET_TIMEOUT_MS).toBe(15_000);
    expect(NOTIFICATION_FANOUT_CONCURRENCY).toBe(5);

    let active = 0;
    let maxActive = 0;
    const delivered: number[] = [];
    await fanOutNotifications([1, 2, 3, 4, 5, 6, 7], async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      if (item === 2) {
        throw new Error("recipient bounce");
      }
      delivered.push(item);
    });

    expect(maxActive).toBeLessThanOrEqual(NOTIFICATION_FANOUT_CONCURRENCY);
    expect(delivered.sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 6, 7]);
  });
});
