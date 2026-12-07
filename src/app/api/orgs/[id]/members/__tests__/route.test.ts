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

const sendEmailMock = vi.fn().mockResolvedValue({ sent: true });
vi.mock("@/lib/email/delivery", () => ({
  sendEmailWithRetryFallback: (...args: unknown[]) => sendEmailMock(...args),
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

describe("POST /api/orgs/[id]/members", () => {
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
            owner_extra_team_seats: 0,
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
    const json = (await res.json()) as {
      invite_kind?: string;
      member?: { email: string; role: string };
    };

    expect(res.status).toBe(201);
    expect(json.invite_kind).toBe("existing_user");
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
            owner_extra_team_seats: 0,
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

  it("creates a pending email signup invitation when inviting an unregistered email", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: ORG_ID,
            name: "Pineforge Digital LLC",
            brand_accent_hex: "#4F46E5",
            owner_plan_tier: "team",
            owner_plan_override_tier: null,
            owner_plan_override_expires_at: null,
            owner_extra_team_seats: 0,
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
        rows: [], // target email not registered yet
      })
      .mockResolvedValueOnce({
        rows: [], // no existing pending email invite
      })
      .mockResolvedValueOnce({
        rows: [], // expire stale invites
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "inv-1",
            email: "newuser@example.com",
            role: "member",
            expires_at: new Date("2026-12-21T00:00:00Z"),
            created_at: new Date("2026-12-07T00:00:00Z"),
          },
        ],
      });

    const req = new Request(`http://localhost:3000/api/orgs/${ORG_ID}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "newuser@example.com", role: "member" }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: ORG_ID }) });
    const json = (await res.json()) as {
      invite_kind?: string;
      email_invite?: { id: string; email: string; status: string };
    };

    expect(res.status).toBe(201);
    expect(json.invite_kind).toBe("email_signup");
    expect(json.email_invite?.id).toBe("inv-1");
    expect(json.email_invite?.email).toBe("newuser@example.com");
    expect(json.email_invite?.status).toBe("pending");
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const emailedPayload = sendEmailMock.mock.calls[0]?.[0] as { text?: string };
    expect(emailedPayload.text).toContain("/signup?orgInvite=");
    expect(emailedPayload.text).toContain("newuser%40example.com");
  });

  it("honors owner_extra_team_seats up to 3 + extra and blocks once exceeded", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: ORG_ID,
            name: "Pineforge Digital LLC",
            brand_accent_hex: null,
            owner_plan_tier: "team",
            owner_plan_override_tier: null,
            owner_plan_override_expires_at: null,
            owner_extra_team_seats: 2, // 5 total seats
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ role: "owner", status: "active" }],
      })
      .mockResolvedValueOnce({
        rows: [{ count: 4 }], // 5th seat allowed
      })
      .mockResolvedValueOnce({
        rows: [{ id: TARGET_ID, email: "fifth@example.com" }],
      })
      .mockResolvedValueOnce({
        rows: [],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "mem-5", created_at: new Date("2026-12-07T00:00:00Z") }],
      });

    const reqAllowed = new Request(
      `http://localhost:3000/api/orgs/${ORG_ID}/members`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "fifth@example.com", role: "member" }),
      },
    );
    const resAllowed = await POST(reqAllowed, {
      params: Promise.resolve({ id: ORG_ID }),
    });
    expect(resAllowed.status).toBe(201);

    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: ORG_ID,
            name: "Pineforge Digital LLC",
            brand_accent_hex: null,
            owner_plan_tier: "team",
            owner_plan_override_tier: null,
            owner_plan_override_expires_at: null,
            owner_extra_team_seats: 2, // 5 total seats
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ role: "owner", status: "active" }],
      })
      .mockResolvedValueOnce({
        rows: [{ count: 5 }], // 6th seat blocked
      });

    const reqBlocked = new Request(
      `http://localhost:3000/api/orgs/${ORG_ID}/members`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "sixth@example.com", role: "member" }),
      },
    );
    const resBlocked = await POST(reqBlocked, {
      params: Promise.resolve({ id: ORG_ID }),
    });
    const blockedJson = (await resBlocked.json()) as {
      error?: string;
      code?: string;
      limit?: number;
    };
    expect(resBlocked.status).toBe(403);
    expect(blockedJson.error).toBe("PLAN_UPGRADE_REQUIRED");
    expect(blockedJson.code).toBe("TEAM_SEAT_LIMIT_EXCEEDED");
    expect(blockedJson.limit).toBe(5);
  });
});
