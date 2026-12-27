import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentSessionMock: vi.fn(),
  enforceUserRateLimitMock: vi.fn(),
  withTransactionMock: vi.fn(),
  assertOrgMemberMfaMock: vi.fn(),
  createPresignedGetUrlsMock: vi.fn(),
  createBurnTokenMock: vi.fn(),
  insertAuditEventMock: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: mocks.getCurrentSessionMock,
}));

vi.mock("@/lib/security/rate-limit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/rate-limit")>(
    "@/lib/security/rate-limit",
  );
  return {
    ...actual,
    enforceUserRateLimit: mocks.enforceUserRateLimitMock,
  };
});

vi.mock("@/lib/db", () => ({
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: mocks.assertOrgMemberMfaMock,
}));

vi.mock("@/lib/storage/s3", () => ({
  createPresignedGetUrls: mocks.createPresignedGetUrlsMock,
  deleteTransferPrefixObjects: vi.fn(),
}));

vi.mock("@/lib/transfers/burn-token", () => ({
  createBurnToken: mocks.createBurnTokenMock,
}));

vi.mock("@/lib/db/audit", () => ({
  insertAuditEvent: mocks.insertAuditEventMock,
}));

import { POST } from "@/app/api/transfers/[id]/quorum/ceremonies/[ceremonyId]/finalize/route";

const TRANSFER_ID = "11111111-1111-4111-8111-111111111111";
const CEREMONY_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ID = "33333333-3333-4333-8333-333333333333";

function makeReq(): Request {
  return new Request(
    `http://localhost/api/transfers/${TRANSFER_ID}/quorum/ceremonies/${CEREMONY_ID}/finalize`,
    { method: "POST" },
  );
}

describe("POST /api/transfers/[id]/quorum/ceremonies/[ceremonyId]/finalize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentSessionMock.mockResolvedValue({
      user: { id: "initiator-1", email: "lead@acme.test" },
    });
    mocks.enforceUserRateLimitMock.mockResolvedValue(null);
    mocks.assertOrgMemberMfaMock.mockResolvedValue(null);
    mocks.createPresignedGetUrlsMock.mockResolvedValue(["https://r2.test/c0"]);
    mocks.createBurnTokenMock.mockReturnValue("burn_tok_quorum_123");
    mocks.insertAuditEventMock.mockResolvedValue(undefined);
  });

  it("requires authentication (401)", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(null);
    const res = await POST(makeReq(), {
      params: Promise.resolve({ id: TRANSFER_ID, ceremonyId: CEREMONY_ID }),
    });
    expect(res.status).toBe(401);
  });

  it("returns 429 when user rate limit is exceeded", async () => {
    mocks.enforceUserRateLimitMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Rate limited" }), { status: 429 }),
    );
    const res = await POST(makeReq(), {
      params: Promise.resolve({ id: TRANSFER_ID, ceremonyId: CEREMONY_ID }),
    });
    expect(res.status).toBe(429);
  });

  it("returns 410 for malformed UUID params", async () => {
    const res = await POST(makeReq(), {
      params: Promise.resolve({ id: "bad", ceremonyId: CEREMONY_ID }),
    });
    expect(res.status).toBe(410);
  });

  it("returns 409 QUORUM_THRESHOLD_NOT_MET when active approvals are insufficient", async () => {
    const txQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: TRANSFER_ID,
            direction: "inbound_dropbox",
            status: "active",
            expires_at: new Date(Date.now() + 60_000),
            organization_id: ORG_ID,
            storage_org_id: null,
            quorum_threshold: 2,
            encrypted_metadata: Buffer.from([1, 2]),
            chunk_count: 1,
            total_size_bytes: "128",
            burn_after_view: true,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ status: "active" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: CEREMONY_ID,
            transfer_id: TRANSFER_ID,
            initiator_user_id: "initiator-1",
            required_shares: 2,
            expires_at: new Date(Date.now() + 60_000),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            ephemeral_public_key: Buffer.from([3]),
            wrapped_mtk: Buffer.from([4]),
            share_index: 1,
            recipient_key_version: 1,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // 0 peer approvals

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: typeof txQuery }) => Promise<unknown>) =>
        fn({ query: txQuery }),
    );

    const res = await POST(makeReq(), {
      params: Promise.resolve({ id: TRANSFER_ID, ceremonyId: CEREMONY_ID }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string; valid_shares: number };
    expect(body.code).toBe("QUORUM_THRESHOLD_NOT_MET");
    expect(body.valid_shares).toBe(1);
  });

  it("sets burn_grace_until and returns burn_token when finalizing a burn_after_view quorum transfer", async () => {
    const txQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: TRANSFER_ID,
            direction: "inbound_dropbox",
            status: "active",
            expires_at: new Date(Date.now() + 60_000),
            organization_id: ORG_ID,
            storage_org_id: null,
            quorum_threshold: 2,
            encrypted_metadata: Buffer.from([1, 2]),
            chunk_count: 1,
            total_size_bytes: "128",
            burn_after_view: true,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ status: "active" }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: CEREMONY_ID,
            transfer_id: TRANSFER_ID,
            initiator_user_id: "initiator-1",
            required_shares: 2,
            expires_at: new Date(Date.now() + 60_000),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            ephemeral_public_key: Buffer.from([3]),
            wrapped_mtk: Buffer.from([4]),
            share_index: 1,
            recipient_key_version: 1,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            approver_user_id: "peer-2",
            share_index: 2,
            ephemeral_public_key: Buffer.from([5]),
            rewrapped_share: Buffer.from([6]),
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE transfers burn_grace_until
      .mockResolvedValueOnce({ rowCount: 1 }); // DELETE ceremony

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: typeof txQuery }) => Promise<unknown>) =>
        fn({ query: txQuery }),
    );

    const res = await POST(makeReq(), {
      params: Promise.resolve({ id: TRANSFER_ID, ceremonyId: CEREMONY_ID }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      burn_after_view: boolean;
      burn_token: string;
      download_urls: string[];
    };
    expect(body.burn_after_view).toBe(true);
    expect(body.burn_token).toBe("burn_tok_quorum_123");
    expect(body.download_urls).toEqual(["https://r2.test/c0"]);
    expect(String(txQuery.mock.calls[5]?.[0])).toContain("burn_grace_until");
    expect(mocks.createBurnTokenMock).toHaveBeenCalledWith(TRANSFER_ID);
  });
});
