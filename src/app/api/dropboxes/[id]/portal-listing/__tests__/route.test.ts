import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthContextMock = vi.fn();
const assertOrgMemberMfaMock = vi.fn();
const insertGovernanceAuditEventMock = vi.fn().mockResolvedValue(undefined);
const txQueryMock = vi.fn();

vi.mock("@/lib/auth/context", () => ({
  resolveAuthContext: (...args: unknown[]) => resolveAuthContextMock(...args),
  assertApiKeyOrgAccess: () => null,
}));

vi.mock("@/lib/operator/auth", () => ({
  enforceWorkspaceWritesOpen: async () => null,
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { developerManage: "developerManage" },
  enforceUserRateLimit: async () => null,
}));

vi.mock("@/lib/security/ip-hash", () => ({
  hashClientIp: () => "hashed-ip-5678",
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: (...args: unknown[]) => assertOrgMemberMfaMock(...args),
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: (...args: unknown[]) =>
    insertGovernanceAuditEventMock(...args),
}));

vi.mock("@/lib/db", () => ({
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

import { PATCH } from "@/app/api/dropboxes/[id]/portal-listing/route";

const DROPBOX_ID = "00000000-0000-4000-8000-000000000300";
const ORG_ID = "00000000-0000-4000-8000-000000000301";
const USER_ID = "00000000-0000-4000-8000-000000000302";

describe("PATCH /api/dropboxes/[id]/portal-listing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthContextMock.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        user: { id: USER_ID, email: "admin@gateward.dev", planTier: "team" },
      },
    });
    assertOrgMemberMfaMock.mockResolvedValue(null);
  });

  it("returns 404 before org-role or MFA checks when caller lacks access (no oracle)", async () => {
    txQueryMock.mockResolvedValueOnce({
      rows: [
        {
          id: DROPBOX_ID,
          owner_id: "00000000-0000-4000-8000-000000000999",
          organization_id: ORG_ID,
          listed_on_portal: false,
          member_role: null,
          member_status: null,
        },
      ],
    });

    const req = new Request(
      `http://localhost:3000/api/dropboxes/${DROPBOX_ID}/portal-listing`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listed_on_portal: true }),
      },
    );

    const res = await PATCH(req, {
      params: Promise.resolve({ id: DROPBOX_ID }),
    });

    expect(res.status).toBe(404);
    expect(assertOrgMemberMfaMock).not.toHaveBeenCalled();
    expect(txQueryMock).toHaveBeenCalledTimes(1);
    expect(insertGovernanceAuditEventMock).not.toHaveBeenCalled();
  });

  it("enforces organization MFA check before updating portal listing", async () => {
    txQueryMock.mockResolvedValueOnce({
      rows: [
        {
          id: DROPBOX_ID,
          owner_id: USER_ID,
          organization_id: ORG_ID,
          listed_on_portal: false,
          member_role: "admin",
          member_status: "active",
        },
      ],
    });
    assertOrgMemberMfaMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "ORG_MFA_REQUIRED" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const req = new Request(
      `http://localhost:3000/api/dropboxes/${DROPBOX_ID}/portal-listing`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listed_on_portal: true }),
      },
    );

    const res = await PATCH(req, {
      params: Promise.resolve({ id: DROPBOX_ID }),
    });

    expect(res.status).toBe(403);
    expect(assertOrgMemberMfaMock).toHaveBeenCalledWith(
      USER_ID,
      ORG_ID,
      expect.anything(),
    );
    expect(txQueryMock).toHaveBeenCalledTimes(1);
    expect(insertGovernanceAuditEventMock).not.toHaveBeenCalled();
  });

  it("updates listing visibility and emits portal.updated governance audit event for org owner/admin", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: DROPBOX_ID,
            owner_id: USER_ID,
            organization_id: ORG_ID,
            listed_on_portal: false,
            member_role: "owner",
            member_status: "active",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ id: DROPBOX_ID, listed_on_portal: true }],
      });

    const req = new Request(
      `http://localhost:3000/api/dropboxes/${DROPBOX_ID}/portal-listing`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listed_on_portal: true }),
      },
    );

    const res = await PATCH(req, {
      params: Promise.resolve({ id: DROPBOX_ID }),
    });
    const json = (await res.json()) as {
      id?: string;
      listed_on_portal?: boolean;
    };

    expect(res.status).toBe(200);
    expect(json).toEqual({ id: DROPBOX_ID, listed_on_portal: true });
    expect(insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scopeType: "org",
        scopeId: ORG_ID,
        actorUserId: USER_ID,
        eventType: "portal.updated",
        targetId: DROPBOX_ID,
        metadata: {
          dropbox_id: DROPBOX_ID,
          listed_on_portal: true,
        },
      }),
    );
  });
});
