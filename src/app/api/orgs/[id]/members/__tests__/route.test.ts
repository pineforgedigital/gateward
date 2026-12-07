import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthContextMock = vi.fn();
const txQueryMock = vi.fn();

vi.mock("@/lib/auth/context", () => ({
  resolveAuthContext: (...args: unknown[]) => resolveAuthContextMock(...args),
  assertApiKeyOrgAccess: () => null,
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { orgMemberInvite: "orgMemberInvite" },
  enforceUserRateLimit: async () => null,
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: async () => null,
}));

vi.mock("@/lib/email/delivery", () => ({
  sendEmailWithRetryFallback: async () => ({ sent: true }),
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: async () => undefined,
}));

vi.mock("@/lib/db", () => ({
  withTransaction: async (fn: (client: { query: typeof txQueryMock }) => Promise<unknown>) =>
    fn({ query: txQueryMock }),
}));

import { POST } from "@/app/api/orgs/[id]/members/route";

const ORG_ID = "00000000-0000-4000-8000-000000000100";
const OWNER_ID = "00000000-0000-4000-8000-000000000001";
const TARGET_ID = "00000000-0000-4000-8000-000000000002";

describe("POST /api/orgs/[id]/members effective owner plan override", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthContextMock.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        user: {
          id: OWNER_ID,
          email: "owner@gateward.dev",
          planTier: "team",
        },
      },
    });
  });

  it("allows inviting a teammate when owner has an active Team plan_override_tier", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: ORG_ID,
            name: "Pineforge Digital LLC",
            brand_accent_hex: null,
            owner_plan_tier: "free",
            owner_plan_override_tier: "team",
            owner_plan_override_expires_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ role: "owner", status: "active" }],
      })
      .mockResolvedValueOnce({
        rows: [{ count: 1 }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: TARGET_ID, email: "teammate@example.com" }],
      })
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "mem-1", created_at: new Date("2026-12-06T00:00:00Z") }],
      });

    const req = new Request(`http://localhost:3000/api/orgs/${ORG_ID}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "teammate@example.com", role: "admin" }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: ORG_ID }) });
    const json = (await res.json()) as { member?: { email: string; role: string } };

    expect(res.status).toBe(201);
    expect(json.member?.email).toBe("teammate@example.com");
    expect(json.member?.role).toBe("admin");
  });

  it("blocks invite with 403 PLAN_UPGRADE_REQUIRED when Team override has expired", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: ORG_ID,
            name: "Pineforge Digital LLC",
            brand_accent_hex: null,
            owner_plan_tier: "free",
            owner_plan_override_tier: "team",
            owner_plan_override_expires_at: new Date("2020-01-01T00:00:00Z"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ role: "owner", status: "active" }],
      })
      .mockResolvedValueOnce({
        rows: [{ count: 1 }],
      });

    const req = new Request(`http://localhost:3000/api/orgs/${ORG_ID}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "teammate@example.com", role: "admin" }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: ORG_ID }) });
    const json = (await res.json()) as { error?: string };

    expect(res.status).toBe(403);
    expect(json.error).toBe("PLAN_UPGRADE_REQUIRED");
  });
});
