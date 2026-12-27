import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthContextMock = vi.fn();
const queryMock = vi.fn();
const withTransactionMock = vi.fn();

vi.mock("@/lib/auth/context", () => ({
  resolveAuthContext: (...args: unknown[]) => resolveAuthContextMock(...args),
  assertApiKeyOrgAccess: () => null,
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: async () => null,
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  withTransaction: (...args: unknown[]) => withTransactionMock(...args),
}));

import { PATCH } from "@/app/api/matters/[id]/route";

const MATTER_ID = "00000000-0000-4000-8000-000000000500";
const ORG_ID = "00000000-0000-4000-8000-000000000501";
const CREATOR_ID = "00000000-0000-4000-8000-000000000502";
const CALLER_ID = "00000000-0000-4000-8000-000000000503";

function makeMatterRow() {
  return {
    id: MATTER_ID,
    creator_user_id: CREATOR_ID,
    organization_id: ORG_ID,
    organization_name: "Acme LLP",
    status: "active",
    encrypted_matter_meta: Buffer.from([1, 2, 3]),
    burned_at: null,
    created_at: new Date("2026-12-26T00:00:00Z"),
    updated_at: new Date("2026-12-26T00:00:00Z"),
    env_recipient_key_version: null,
    env_ephemeral_public_key: null,
    env_wrapped_matter_key: null,
  };
}

describe("PATCH /api/matters/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveAuthContextMock.mockResolvedValue({
      ok: true,
      auth: {
        authType: "session",
        user: { id: CALLER_ID, email: "user@gateward.dev", planTier: "team" },
      },
    });
  });

  it("rejects regular org members (non-creator) with 403 before opening a transaction", async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [makeMatterRow()] })
      .mockResolvedValueOnce({ rows: [{ role: "member" }] });

    const req = new Request(`http://localhost:3000/api/matters/${MATTER_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "closed" }),
    });

    const res = await PATCH(req, {
      params: Promise.resolve({ id: MATTER_ID }),
    });

    expect(res.status).toBe(403);
    expect(withTransactionMock).not.toHaveBeenCalled();
  });

  it("allows org owner and admin to update matter status", async () => {
    for (const role of ["owner", "admin"] as const) {
      vi.clearAllMocks();
      queryMock
        .mockResolvedValueOnce({ rows: [makeMatterRow()] })
        .mockResolvedValueOnce({ rows: [{ role }] });
      withTransactionMock.mockImplementationOnce(
        async (
          fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>,
        ) => {
          const clientQuery = vi
            .fn()
            .mockResolvedValueOnce({ rows: [{ status: "active" }] })
            .mockResolvedValueOnce({
              rows: [
                {
                  status: "closed",
                  updated_at: new Date("2026-12-26T01:00:00Z"),
                },
              ],
            });
          return fn({ query: clientQuery });
        },
      );

      const req = new Request(
        `http://localhost:3000/api/matters/${MATTER_ID}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "closed" }),
        },
      );

      const res = await PATCH(req, {
        params: Promise.resolve({ id: MATTER_ID }),
      });
      const json = (await res.json()) as { ok?: boolean; status?: string };

      expect(res.status).toBe(200);
      expect(json.ok).toBe(true);
      expect(json.status).toBe("closed");
    }
  });
});
