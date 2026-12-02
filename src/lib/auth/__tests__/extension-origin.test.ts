import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateApiKey } from "@/lib/auth/api-keys";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  enforceApiKeyRateLimitMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  resolveVerifiedCustomDomainOrgIdMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
}));

vi.mock("@/lib/security/rate-limit", () => ({
  enforceApiKeyRateLimit: mocks.enforceApiKeyRateLimitMock,
  RATE_LIMITS: {
    apiKeyRequest: { key: "api_key_request", limit: 120, windowSeconds: 60 },
  },
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getCurrentSession: mocks.getCurrentSessionMock,
  };
});

vi.mock("@/lib/orgs/domains", () => ({
  CUSTOM_HOSTNAME_HEADER: "x-gateward-custom-hostname",
  CUSTOM_ORG_ID_HEADER: "x-gateward-custom-org-id",
  resolveVerifiedCustomDomainOrgId: mocks.resolveVerifiedCustomDomainOrgIdMock,
}));

import { resolveAuthContext } from "@/lib/auth/context";
import { proxy } from "@/proxy";

describe("Browser extension Origin handling (chrome-extension:// & moz-extension://)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enforceApiKeyRateLimitMock.mockResolvedValue(null);
    mocks.getCurrentSessionMock.mockResolvedValue(null);
    mocks.resolveVerifiedCustomDomainOrgIdMock.mockResolvedValue(null);
  });

  it("allows proxy() pass-through for POST /api/transfers/init from extension origins with Bearer auth", async () => {
    const origins = [
      "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
      "moz-extension://12345678-1234-4123-8123-123456789abc",
    ];

    for (const origin of origins) {
      const req = new NextRequest("http://localhost:3000/api/transfers/init", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin,
          authorization: "Bearer gw_live_test_placeholder_0123456789abcdef",
          "content-type": "application/json",
        },
      });

      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Security-Policy")).toContain(
        "default-src 'none'",
      );
    }
  });

  it("authenticates Bearer gw_live_* requests carrying chrome-extension:// or moz-extension:// Origin headers without cookie session fallback", async () => {
    const generated = generateApiKey();
    const origins = [
      "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
      "moz-extension://12345678-1234-4123-8123-123456789abc",
    ];

    for (const origin of origins) {
      mocks.queryMock.mockResolvedValueOnce({
        rows: [
          {
            key_id: "00000000-0000-4000-8000-000000000010",
            organization_id: null,
            scopes: ["transfers:write"],
            org_member_active: true,
            user_id: "00000000-0000-4000-8000-000000000001",
            email: "sender@example.com",
            public_key: Buffer.alloc(32, 7),
            plan_tier: "free",
            user_created_at: new Date("2026-01-01T00:00:00.000Z"),
          },
        ],
      });
      mocks.queryMock.mockResolvedValueOnce({ rows: [] });

      const request = new Request("http://localhost:3000/api/transfers/init", {
        method: "POST",
        headers: {
          Origin: origin,
          Authorization: `Bearer ${generated.token}`,
          "Content-Type": "application/json",
        },
      });

      const result = await resolveAuthContext(request, "transfers:write");
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.auth.authType).toBe("api_key");
        expect(result.auth.apiKeyScopes).toContain("transfers:write");
      }
      expect(mocks.getCurrentSessionMock).not.toHaveBeenCalled();
    }
  });
});
