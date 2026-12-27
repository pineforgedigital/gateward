import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
const txQueryMock = vi.fn();
const insertAuditEventMock = vi.fn().mockResolvedValue(undefined);
const enqueueWebhookEventMock = vi.fn().mockResolvedValue(undefined);
const deleteTransferPrefixObjectsMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@/lib/auth/context", () => ({
  assertTransferApiKeyOrgAccess: () => null,
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: async () => null,
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

vi.mock("@/lib/db/audit", () => ({
  insertAuditEvent: (...args: unknown[]) => insertAuditEventMock(...args),
}));

vi.mock("@/lib/webhooks/outbox", () => ({
  enqueueWebhookEvent: (...args: unknown[]) => enqueueWebhookEventMock(...args),
}));

vi.mock("@/lib/storage/s3", () => ({
  deleteTransferPrefixObjects: (...args: unknown[]) =>
    deleteTransferPrefixObjectsMock(...args),
}));

import { executeManualTransferBurn } from "@/lib/transfers/burn-service";

const TRANSFER_ID = "00000000-0000-4000-8000-000000000600";
const USER_ID = "00000000-0000-4000-8000-000000000601";

const mockAuth = {
  authType: "session" as const,
  user: {
    id: USER_ID,
    email: "sender@gateward.dev",
    planTier: "pro" as const,
  },
} as Parameters<typeof executeManualTransferBurn>[0]["auth"];

describe("executeManualTransferBurn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits audit and transfer.burned webhook on first burn even when storage_purged_at is already set", async () => {
    const purgedDate = new Date("2026-12-26T00:00:00Z");
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: TRANSFER_ID,
            sender_id: USER_ID,
            recipient_id: null,
            direction: "outbound_link",
            organization_id: null,
            resolved_org_id: null,
            storage_org_id: null,
            chunk_count: 1,
            status: "active",
            storage_purged_at: purgedDate,
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ status: "burned" }],
      });

    txQueryMock
      .mockResolvedValueOnce({ rows: [{ storage_purged_at: purgedDate }] })
      .mockResolvedValue({ rowCount: 0, rows: [] });

    const result = await executeManualTransferBurn({
      transferId: TRANSFER_ID,
      auth: mockAuth,
      ipHash: "hashed-ip-burn",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe("burned");
      expect(result.purged).toBe(true);
    }
    expect(insertAuditEventMock).toHaveBeenCalledTimes(1);
    expect(insertAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        transferId: TRANSFER_ID,
        actorUserId: USER_ID,
        eventType: "burned_manual",
      }),
    );
    expect(enqueueWebhookEventMock).toHaveBeenCalledTimes(1);
    expect(enqueueWebhookEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: USER_ID,
        eventType: "transfer.burned",
      }),
    );
  });

  it("returns idempotently without duplicate audit or webhook when already burned and purged", async () => {
    const purgedDate = new Date("2026-12-26T00:00:00Z");
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: TRANSFER_ID,
          sender_id: USER_ID,
          recipient_id: null,
          direction: "outbound_link",
          organization_id: null,
          resolved_org_id: null,
          storage_org_id: null,
          chunk_count: 1,
          status: "burned",
          storage_purged_at: purgedDate,
        },
      ],
    });

    const result = await executeManualTransferBurn({
      transferId: TRANSFER_ID,
      auth: mockAuth,
      ipHash: "hashed-ip-burn",
    });

    expect(result.ok).toBe(true);
    expect(insertAuditEventMock).not.toHaveBeenCalled();
    expect(enqueueWebhookEventMock).not.toHaveBeenCalled();
    expect(deleteTransferPrefixObjectsMock).not.toHaveBeenCalled();
  });
});
