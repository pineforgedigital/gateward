import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  enforceIpRateLimitMock: vi.fn(),
  verifyBurnTokenMock: vi.fn(),
  deleteTransferPrefixObjectsMock: vi.fn(),
  insertAuditEventMock: vi.fn(),
  dispatchTransferBurnedNotificationMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/security/rate-limit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/rate-limit")>(
    "@/lib/security/rate-limit",
  );
  return {
    ...actual,
    enforceIpRateLimit: mocks.enforceIpRateLimitMock,
  };
});

vi.mock("@/lib/transfers/burn-token", () => ({
  verifyBurnToken: mocks.verifyBurnTokenMock,
}));

vi.mock("@/lib/storage/s3", () => ({
  deleteTransferPrefixObjects: mocks.deleteTransferPrefixObjectsMock,
}));

vi.mock("@/lib/db/audit", () => ({
  insertAuditEvent: mocks.insertAuditEventMock,
}));

vi.mock("@/lib/email/notifications", () => ({
  dispatchTransferBurnedNotification: mocks.dispatchTransferBurnedNotificationMock,
}));

import { POST } from "@/app/api/transfers/[id]/confirm-burn/route";

const TRANSFER_ID = "11111111-1111-4111-8111-111111111111";

function makeReq(body: unknown): Request {
  return new Request(`http://localhost/api/transfers/${TRANSFER_ID}/confirm-burn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/transfers/[id]/confirm-burn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enforceIpRateLimitMock.mockResolvedValue(null);
    mocks.verifyBurnTokenMock.mockReturnValue(true);
    mocks.deleteTransferPrefixObjectsMock.mockResolvedValue(undefined);
    mocks.insertAuditEventMock.mockResolvedValue(undefined);
    mocks.dispatchTransferBurnedNotificationMock.mockResolvedValue(undefined);
  });

  it("returns 429 immediately when IP rate limit trips", async () => {
    mocks.enforceIpRateLimitMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Too many requests" }), { status: 429 }),
    );
    const res = await POST(makeReq({ burn_token: "tok" }), {
      params: Promise.resolve({ id: TRANSFER_ID }),
    });
    expect(res.status).toBe(429);
    expect(mocks.queryMock).not.toHaveBeenCalled();
  });

  it("rejects missing or invalid burn_token with 403 INVALID_BURN_TOKEN", async () => {
    mocks.verifyBurnTokenMock.mockReturnValueOnce(false);
    const res = await POST(makeReq({ burn_token: "bad" }), {
      params: Promise.resolve({ id: TRANSFER_ID }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("INVALID_BURN_TOKEN");
    expect(mocks.queryMock).not.toHaveBeenCalled();
  });

  it("rejects active or ineligible transfer with 409", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          sender_id: "user-1",
          burn_after_view: false,
          max_downloads: null,
          storage_org_id: null,
          status: "active",
          storage_purged_at: null,
        },
      ],
    });
    const res = await POST(makeReq({ burn_token: "valid-token" }), {
      params: Promise.resolve({ id: TRANSFER_ID }),
    });
    expect(res.status).toBe(409);
  });

  it("purges storage, clears burn_grace_until, deletes chunks/otps, and records audit event", async () => {
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          sender_id: "user-1",
          burn_after_view: true,
          max_downloads: 1,
          storage_org_id: null,
          status: "burned",
          storage_purged_at: null,
        },
      ],
    });

    const txQuery = vi
      .fn()
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: TRANSFER_ID }] })
      .mockResolvedValueOnce({ rowCount: 2 })
      .mockResolvedValueOnce({ rowCount: 1 });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: typeof txQuery }) => Promise<unknown>) =>
        fn({ query: txQuery }),
    );

    const res = await POST(makeReq({ burn_token: "valid-token" }), {
      params: Promise.resolve({ id: TRANSFER_ID }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ purged: true });
    expect(mocks.deleteTransferPrefixObjectsMock).toHaveBeenCalledWith(TRANSFER_ID, null);
    expect(String(txQuery.mock.calls[0]?.[0])).toContain("burn_grace_until = NULL");
    expect(String(txQuery.mock.calls[0]?.[0])).toContain("server_key_share = NULL");
    expect(mocks.insertAuditEventMock).toHaveBeenCalledTimes(1);
  });
});
