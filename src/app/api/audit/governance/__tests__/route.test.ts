import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthContextMock = vi.fn();
const queryMock = vi.fn();
const assertOrgMemberMfaMock = vi.fn();

vi.mock("@/lib/auth/context", () => ({
  resolveAuthContext: (...args: unknown[]) => resolveAuthContextMock(...args),
  assertApiKeyOrgAccess: () => null,
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: (...args: unknown[]) => assertOrgMemberMfaMock(...args),
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { auditRead: "auditRead", auditVerify: "auditVerify" },
  enforceUserRateLimit: async () => null,
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
}));

import { GET } from "@/app/api/audit/governance/route";

const ORG_ID = "00000000-0000-4000-8000-000000000400";
const USER_ID = "00000000-0000-4000-8000-000000000401";

describe("GET /api/audit/governance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgMemberMfaMock.mockResolvedValue(null);
    resolveAuthContextMock.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        user: { id: USER_ID, email: "member@gateward.dev", planTier: "team" },
      },
    });
  });

  it("denies regular org members with 403 when querying scope=org", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [{ role: "member" }],
    });

    const req = new Request(
      `http://localhost:3000/api/audit/governance?scope=org&org_id=${ORG_ID}`,
    );
    const res = await GET(req);
    const json = (await res.json()) as { error?: string };

    expect(res.status).toBe(403);
    expect(json.error).toContain("owners or admins");
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it("allows org owner and admin to read org governance audit events", async () => {
    for (const role of ["owner", "admin"] as const) {
      vi.clearAllMocks();
      queryMock
        .mockResolvedValueOnce({ rows: [{ role }] })
        .mockResolvedValueOnce({
          rows: [
            {
              seq: "1",
              id: "ev-1",
              scope_type: "org",
              scope_id: ORG_ID,
              actor_user_id: USER_ID,
              event_type: "portal.updated",
              target_id: "target-1",
              metadata_json: {},
              ip_hash: "abcdef0123456789",
              prev_event_hash: "0".repeat(64),
              event_hash: "1".repeat(64),
              created_at: new Date("2026-12-26T00:00:00Z"),
            },
          ],
        });

      const req = new Request(
        `http://localhost:3000/api/audit/governance?scope=org&org_id=${ORG_ID}`,
      );
      const res = await GET(req);
      const json = (await res.json()) as {
        scope?: string;
        events?: Array<{ seq: number; event_type: string }>;
      };

      expect(res.status).toBe(200);
      expect(json.scope).toBe("org");
      expect(json.events).toHaveLength(1);
      expect(json.events?.[0]?.event_type).toBe("portal.updated");
    }
  });
});
