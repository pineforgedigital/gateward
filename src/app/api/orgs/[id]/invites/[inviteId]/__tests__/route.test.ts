import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthContextMock = vi.fn();
const txQueryMock = vi.fn();
const insertGovernanceAuditMock = vi.fn().mockResolvedValue(undefined);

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

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: (...args: unknown[]) =>
    insertGovernanceAuditMock(...args),
}));

vi.mock("@/lib/db", () => ({
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

import { DELETE } from "@/app/api/orgs/[id]/invites/[inviteId]/route";

const ORG_ID = "00000000-0000-4000-8000-000000000100";
const INVITE_ID = "00000000-0000-4000-8000-000000000200";
const USER_ID = "00000000-0000-4000-8000-000000000001";

describe("DELETE /api/orgs/[id]/invites/[inviteId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthContextMock.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        user: {
          id: USER_ID,
          email: "owner@gateward.dev",
          planTier: "team",
        },
      },
    });
  });

  it("revokes a pending email invite when actor is an active owner/admin", async () => {
    txQueryMock
      .mockResolvedValueOnce({ rows: [{ role: "owner", status: "active" }] })
      .mockResolvedValueOnce({ rows: [{ id: INVITE_ID, role: "member" }] });

    const req = new Request(
      `http://localhost:3000/api/orgs/${ORG_ID}/invites/${INVITE_ID}`,
      { method: "DELETE" },
    );
    const res = await DELETE(req, {
      params: Promise.resolve({ id: ORG_ID, inviteId: INVITE_ID }),
    });
    const json = (await res.json()) as { revoked?: boolean; invite_id?: string };

    expect(res.status).toBe(200);
    expect(json.revoked).toBe(true);
    expect(json.invite_id).toBe(INVITE_ID);
    expect(insertGovernanceAuditMock).toHaveBeenCalledTimes(1);
  });

  it("rejects non-admin organization members with 403", async () => {
    txQueryMock.mockResolvedValueOnce({
      rows: [{ role: "member", status: "active" }],
    });

    const req = new Request(
      `http://localhost:3000/api/orgs/${ORG_ID}/invites/${INVITE_ID}`,
      { method: "DELETE" },
    );
    const res = await DELETE(req, {
      params: Promise.resolve({ id: ORG_ID, inviteId: INVITE_ID }),
    });

    expect(res.status).toBe(403);
  });

  it("returns 404 when the pending invitation does not exist", async () => {
    txQueryMock
      .mockResolvedValueOnce({ rows: [{ role: "admin", status: "active" }] })
      .mockResolvedValueOnce({ rows: [] });

    const req = new Request(
      `http://localhost:3000/api/orgs/${ORG_ID}/invites/${INVITE_ID}`,
      { method: "DELETE" },
    );
    const res = await DELETE(req, {
      params: Promise.resolve({ id: ORG_ID, inviteId: INVITE_ID }),
    });

    expect(res.status).toBe(404);
  });
});
