import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  resolveDatabaseConnectionTimeoutMs,
  resolveDatabasePoolMax,
} from "@/lib/db";
import { sanitizeEmailSubject } from "@/lib/email/mailer";
import { proxy } from "@/proxy";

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

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    query: mockQuery,
  };
});

import { GET as auditGet } from "@/app/api/audit/route";

describe("Pass 2 Batch 2 Security Hardening & Polish (C1-L1..C1-L3, DB Pool)", () => {
  it("strips CR/LF and control characters from dynamic email subjects (C1-L1)", () => {
    expect(
      sanitizeEmailSubject("Gateward — New submission in Tax\r\nBcc: attacker@evil.test\x00"),
    ).toBe("Gateward — New submission in Tax Bcc: attacker@evil.test");
    expect(sanitizeEmailSubject("  Normal\tSubject\nLine  ")).toBe(
      "Normal Subject Line",
    );
    expect(sanitizeEmailSubject("A".repeat(400)).length).toBe(300);
  });

  it("neutralizes spreadsheet formula prefixes in GET /api/audit?export=csv (C1-L2)", async () => {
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
    mockQuery.mockResolvedValue({
      rows: [
        {
          seq: "1",
          id: "=CMD|' /C calc'!A0",
          chain_user_id: userId,
          transfer_id: "22222222-2222-4222-8222-222222222222",
          actor_user_id: userId,
          event_type: "created",
          ip_hash: "0123456789abcdef0123456789abcdef",
          prev_event_hash: "0".repeat(64),
          event_hash: "1".repeat(64),
          created_at: new Date("2026-12-03T12:00:00.000Z"),
        },
      ],
    });

    const res = await auditGet(
      new Request("https://gateward.dev/api/audit?export=csv"),
    );
    expect(res.status).toBe(200);
    const csv = await res.text();
    const lines = csv.split("\n");
    expect(lines[1]).toContain(`"'=CMD|' /C calc'!A0"`);
  });

  it("blocks downgraded http:// Origin in production CSRF checks unless dev/loopback storage is enabled (C1-L3)", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    const prevLoopback = process.env.ALLOW_DEV_LOOPBACK_STORAGE;

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = "https://gateward.dev";
    delete process.env.ALLOW_DEV_LOOPBACK_STORAGE;

    try {
      const httpOriginReq = new NextRequest(
        "https://gateward.dev/api/transfers/init",
        {
          method: "POST",
          headers: {
            host: "gateward.dev",
            origin: "http://gateward.dev",
          },
        },
      );
      const httpRes = await proxy(httpOriginReq);
      expect(httpRes.status).toBe(403);

      const httpsOriginReq = new NextRequest(
        "https://gateward.dev/api/transfers/init",
        {
          method: "POST",
          headers: {
            host: "gateward.dev",
            origin: "https://gateward.dev",
          },
        },
      );
      const httpsRes = await proxy(httpsOriginReq);
      expect(httpsRes.status).not.toBe(403);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        prevNodeEnv;
      if (prevAppUrl === undefined) {
        delete process.env.NEXT_PUBLIC_APP_URL;
      } else {
        process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
      }
      if (prevLoopback === undefined) {
        delete process.env.ALLOW_DEV_LOOPBACK_STORAGE;
      } else {
        process.env.ALLOW_DEV_LOOPBACK_STORAGE = prevLoopback;
      }
    }
  });

  it("parses and bounds DATABASE_POOL_MAX and DATABASE_CONNECTION_TIMEOUT_MS safely", () => {
    expect(resolveDatabasePoolMax({})).toBe(10);
    expect(resolveDatabasePoolMax({ DATABASE_POOL_MAX: "20" })).toBe(20);
    expect(resolveDatabasePoolMax({ DATABASE_POOL_MAX: "0" })).toBe(1);
    expect(resolveDatabasePoolMax({ DATABASE_POOL_MAX: "999" })).toBe(100);
    expect(resolveDatabasePoolMax({ DATABASE_POOL_MAX: "invalid" })).toBe(10);

    expect(resolveDatabaseConnectionTimeoutMs({})).toBe(5000);
    expect(
      resolveDatabaseConnectionTimeoutMs({
        DATABASE_CONNECTION_TIMEOUT_MS: "8000",
      }),
    ).toBe(8000);
    expect(
      resolveDatabaseConnectionTimeoutMs({
        DATABASE_CONNECTION_TIMEOUT_MS: "100",
      }),
    ).toBe(500);
    expect(
      resolveDatabaseConnectionTimeoutMs({
        DATABASE_CONNECTION_TIMEOUT_MS: "999999",
      }),
    ).toBe(30000);
  });
});
