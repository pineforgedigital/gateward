import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { extractClientIp } from "@/lib/security/ip-hash";
import { RATE_LIMITS } from "@/lib/security/rate-limit";
import { sendPinnedHttpRequest } from "@/lib/security/ssrf";

const {
  mockResolveAuthContext,
  mockEnforceUserRateLimit,
  mockQuery,
} = vi.hoisted(() => ({
  mockResolveAuthContext: vi.fn(),
  mockEnforceUserRateLimit: vi.fn(),
  mockQuery: vi.fn(),
}));

vi.mock("@/lib/auth/context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/context")>();
  return {
    ...actual,
    resolveAuthContext: mockResolveAuthContext,
  };
});

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceUserRateLimit: mockEnforceUserRateLimit,
  };
});

vi.mock("@/lib/db", () => ({
  query: mockQuery,
}));

import { GET as auditGet } from "@/app/api/audit/route";
import { GET as governanceAuditGet } from "@/app/api/audit/governance/route";

describe("Pass 2 Batch 1 Security Hardening (C1-H1, C1-M1..C1-M4)", () => {
  it("keeps audit_events actor_user_id and transfer_id free of ON DELETE SET NULL in schema.sql (C1-H1)", () => {
    const schemaPath = path.resolve(process.cwd(), "src/lib/db/schema.sql");
    const schemaSql = readFileSync(schemaPath, "utf8");
    const tableMatch = schemaSql.match(
      /CREATE TABLE IF NOT EXISTS audit_events \(([\s\S]*?)\);/,
    );
    expect(tableMatch).not.toBeNull();
    const tableBody = tableMatch![1]!;
    expect(tableBody).not.toMatch(/transfer_id\s+UUID\s+REFERENCES/i);
    expect(tableBody).not.toMatch(/actor_user_id\s+UUID\s+REFERENCES/i);
  });

  it("ignores spoofed CF-Connecting-IP unless TRUST_CF_CONNECTING_IP=true is explicitly set (C1-M1)", () => {
    const headers = new Headers({
      "cf-connecting-ip": "198.51.100.250",
      "x-forwarded-for": "192.0.2.10, 203.0.113.44",
    });

    expect(
      extractClientIp(headers, {
        NODE_ENV: "production",
        TRUSTED_PROXY_HOPS: "1",
      }),
    ).toBe("203.0.113.44");

    expect(
      extractClientIp(headers, {
        NODE_ENV: "production",
        TRUST_CF_CONNECTING_IP: "false",
        TRUSTED_PROXY_HOPS: "1",
      }),
    ).toBe("203.0.113.44");

    expect(
      extractClientIp(headers, {
        NODE_ENV: "production",
        TRUST_CF_CONNECTING_IP: "true",
        TRUSTED_PROXY_HOPS: "1",
      }),
    ).toBe("198.51.100.250");
  });

  it("aborts slow-drip responses via wall-clock deadline in sendPinnedHttpRequest (C1-M2)", async () => {
    const timers: ReturnType<typeof setInterval>[] = [];
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.write("a");
      const interval = setInterval(() => {
        if (!res.destroyed) {
          res.write("b");
        }
      }, 30);
      timers.push(interval);
      res.on("close", () => clearInterval(interval));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected numeric listening port");
    }

    const startedAt = Date.now();
    try {
      await expect(
        sendPinnedHttpRequest({
          url: `http://127.0.0.1:${address.port}/slow-drip`,
          resolvedAddresses: [{ address: "127.0.0.1", family: 4 }],
          method: "POST",
          body: "{}",
          timeoutMs: 120,
          maxResponseBytes: 4096,
        }),
      ).rejects.toThrow(/wall-clock timeout/i);

      const elapsed = Date.now() - startedAt;
      expect(elapsed).toBeLessThan(1000);
    } finally {
      for (const t of timers) clearInterval(t);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("enforces user rate limits and keyset pagination on GET /api/audit?verify=1 (C1-M3)", async () => {
    mockResolveAuthContext.mockReset();
    mockEnforceUserRateLimit.mockReset();
    mockQuery.mockReset();

    const userId = "11111111-1111-4111-8111-111111111111";
    mockResolveAuthContext.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        apiKeyOrganizationId: null,
        user: { id: userId, planTier: "pro" },
      },
    });
    mockEnforceUserRateLimit.mockResolvedValue(null);

    const now = new Date("2026-12-03T12:00:00.000Z");
    mockQuery.mockResolvedValue({
      rows: [
        {
          seq: "11",
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
          chain_user_id: userId,
          transfer_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
          actor_user_id: userId,
          event_type: "created",
          ip_hash: "0123456789abcdef0123456789abcdef",
          prev_event_hash: "0".repeat(64),
          event_hash: "1".repeat(64),
          created_at: now,
        },
        {
          seq: "12",
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
          chain_user_id: userId,
          transfer_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
          actor_user_id: userId,
          event_type: "revealed",
          ip_hash: "0123456789abcdef0123456789abcdef",
          prev_event_hash: "1".repeat(64),
          event_hash: "2".repeat(64),
          created_at: now,
        },
        {
          seq: "13",
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
          chain_user_id: userId,
          transfer_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
          actor_user_id: userId,
          event_type: "burned_manual",
          ip_hash: "0123456789abcdef0123456789abcdef",
          prev_event_hash: "2".repeat(64),
          event_hash: "3".repeat(64),
          created_at: now,
        },
      ],
    });

    const res = await auditGet(
      new Request("https://gateward.dev/api/audit?verify=1&after_seq=10&limit=2"),
    );
    expect(res.status).toBe(200);
    expect(mockEnforceUserRateLimit).toHaveBeenCalledWith(
      userId,
      RATE_LIMITS.auditVerify,
    );

    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("AND ae.seq > $2::bigint");
    expect(sql).toContain("LIMIT $3");
    expect(params).toEqual([userId, "10", 3]);

    const body = (await res.json()) as {
      events: { seq: number }[];
      has_more: boolean;
      next_after_seq: number | null;
    };
    expect(body.events).toHaveLength(2);
    expect(body.has_more).toBe(true);
    expect(body.next_after_seq).toBe(12);
  });

  it("enforces user rate limits and keyset pagination on GET /api/audit/governance?verify=1 (C1-M3)", async () => {
    mockResolveAuthContext.mockReset();
    mockEnforceUserRateLimit.mockReset();
    mockQuery.mockReset();

    const userId = "11111111-1111-4111-8111-111111111111";
    mockResolveAuthContext.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        apiKeyOrganizationId: null,
        user: { id: userId, planTier: "pro" },
      },
    });
    mockEnforceUserRateLimit.mockResolvedValue(null);

    const now = new Date("2026-12-03T12:00:00.000Z");
    mockQuery.mockResolvedValue({
      rows: [
        {
          seq: "21",
          id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
          scope_type: "user",
          scope_id: userId,
          actor_user_id: userId,
          event_type: "apikey.created",
          target_id: null,
          metadata_json: {},
          ip_hash: "0123456789abcdef0123456789abcdef",
          prev_event_hash: "0".repeat(64),
          event_hash: "a".repeat(64),
          created_at: now,
        },
        {
          seq: "22",
          id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
          scope_type: "user",
          scope_id: userId,
          actor_user_id: userId,
          event_type: "apikey.revoked",
          target_id: null,
          metadata_json: {},
          ip_hash: "0123456789abcdef0123456789abcdef",
          prev_event_hash: "a".repeat(64),
          event_hash: "b".repeat(64),
          created_at: now,
        },
      ],
    });

    const res = await governanceAuditGet(
      new Request(
        "https://gateward.dev/api/audit/governance?scope=user&verify=1&after_seq=20&limit=1",
      ),
    );
    expect(res.status).toBe(200);
    expect(mockEnforceUserRateLimit).toHaveBeenCalledWith(
      userId,
      RATE_LIMITS.auditVerify,
    );

    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("AND gae.seq > $3::bigint");
    expect(sql).toContain("LIMIT $4");
    expect(params).toEqual(["user", userId, "20", 2]);

    const body = (await res.json()) as {
      events: { seq: number }[];
      has_more: boolean;
      next_after_seq: number | null;
    };
    expect(body.events).toHaveLength(1);
    expect(body.has_more).toBe(true);
    expect(body.next_after_seq).toBe(21);
  });

  it("gates org recipient_id audit reads on active org membership in GET /api/audit (C1-M4)", async () => {
    mockResolveAuthContext.mockReset();
    mockEnforceUserRateLimit.mockReset();
    mockQuery.mockReset();

    const userId = "11111111-1111-4111-8111-111111111111";
    mockResolveAuthContext.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        apiKeyOrganizationId: null,
        user: { id: userId, planTier: "pro" },
      },
    });
    mockEnforceUserRateLimit.mockResolvedValue(null);
    mockQuery.mockResolvedValue({ rows: [] });

    const res = await auditGet(new Request("https://gateward.dev/api/audit"));
    expect(res.status).toBe(200);
    expect(mockEnforceUserRateLimit).toHaveBeenCalledWith(
      userId,
      RATE_LIMITS.auditRead,
    );
    const [sql] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("COALESCE(t.organization_id, d_scope.organization_id) IS NULL");
    expect(sql).toContain("om_rec.status = 'active'");
  });
});
