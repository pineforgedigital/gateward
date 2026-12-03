import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeBase64Url } from "@/lib/crypto";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  deleteTransferPrefixObjectsMock: vi.fn(),
  deleteRoomPrefixObjectsMock: vi.fn(),
  deleteRoomItemPrefixObjectsMock: vi.fn(),
  insertAuditEventMock: vi.fn(),
  enforceIpRateLimitMock: vi.fn(),
  verifyTransferChunksInStorageMock: vi.fn(),
  persistVerifiedChunksMock: vi.fn(),
  enqueueWebhookEventMock: vi.fn(),
  dispatchDropboxSubmissionNotificationMock: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    query: mocks.queryMock,
    withTransaction: mocks.withTransactionMock,
  };
});

vi.mock("@/lib/storage/s3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage/s3")>();
  return {
    ...actual,
    deleteTransferPrefixObjects: mocks.deleteTransferPrefixObjectsMock,
    deleteRoomPrefixObjects: mocks.deleteRoomPrefixObjectsMock,
    deleteRoomItemPrefixObjects: mocks.deleteRoomItemPrefixObjectsMock,
  };
});

vi.mock("@/lib/db/audit", () => ({
  insertAuditEvent: mocks.insertAuditEventMock,
}));

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceIpRateLimit: mocks.enforceIpRateLimitMock,
  };
});

vi.mock("@/lib/storage/verify-chunks", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/storage/verify-chunks")>();
  return {
    ...actual,
    verifyTransferChunksInStorage: mocks.verifyTransferChunksInStorageMock,
    persistVerifiedChunks: mocks.persistVerifiedChunksMock,
  };
});

vi.mock("@/lib/webhooks/outbox", () => ({
  enqueueWebhookEvent: mocks.enqueueWebhookEventMock,
}));

vi.mock("@/lib/email/notifications", () => ({
  dispatchDropboxSubmissionNotification:
    mocks.dispatchDropboxSubmissionNotificationMock,
}));

import { POST as dropboxCompletePost } from "@/app/api/dropboxes/[id]/complete/route";
import { runReaperSweep } from "@/lib/jobs/handlers";
import {
  enqueuePeriodicJobIfAbsent,
  isPeriodicJobUniqueConflict,
} from "@/lib/jobs/worker";
import { getEnabledByosOrgId } from "@/lib/storage/s3";

describe("Pass 2 Audit Batch 3 — DB Pool, Locks & Queue Safety (C-1..C-4, H-1)", () => {
  const prevPool = globalThis.__gatewardPgPool;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    const actualDb = await vi.importActual<typeof import("@/lib/db")>(
      "@/lib/db",
    );
    if (
      globalThis.__gatewardPgPool &&
      globalThis.__gatewardPgPool !== prevPool
    ) {
      const current = globalThis.__gatewardPgPool;
      globalThis.__gatewardPgPool = prevPool;
      if (typeof current.end === "function") {
        await current.end().catch(() => undefined);
      }
    } else {
      globalThis.__gatewardPgPool = prevPool;
    }
    void actualDb;
  });

  it("handles 23505 periodic job unique conflicts cleanly without failing sweeps (C-1)", async () => {
    const conflictErr = Object.assign(new Error("duplicate key value"), {
      code: "23505",
      constraint: "idx_background_jobs_periodic_unique",
    });
    expect(isPeriodicJobUniqueConflict(conflictErr)).toBe(true);
    expect(
      isPeriodicJobUniqueConflict({
        code: "23505",
        constraint: "users_email_key",
      }),
    ).toBe(false);
    expect(isPeriodicJobUniqueConflict({ code: "40P01" })).toBe(false);

    mocks.queryMock.mockRejectedValueOnce(conflictErr);
    await expect(enqueuePeriodicJobIfAbsent("reaper.sweep")).resolves.toEqual({
      enqueued: false,
      id: null,
    });

    mocks.queryMock.mockResolvedValueOnce({
      rows: [{ id: "job-periodic-1" }],
      rowCount: 1,
    });
    await expect(
      enqueuePeriodicJobIfAbsent("webhooks.dispatch"),
    ).resolves.toEqual({
      enqueued: true,
      id: "job-periodic-1",
    });

    mocks.queryMock.mockRejectedValueOnce(new Error("connection reset"));
    await expect(enqueuePeriodicJobIfAbsent("reaper.sweep")).rejects.toThrow(
      "connection reset",
    );
  });

  it("uses the provided transaction client in getEnabledByosOrgId without touching the pool (C-2)", async () => {
    const txClientQuery = vi.fn().mockResolvedValueOnce({
      rows: [{ organization_id: "org-byos-1" }],
    });

    const result = await getEnabledByosOrgId("org-byos-1", {
      query: txClientQuery,
    });

    expect(result).toBe("org-byos-1");
    expect(txClientQuery).toHaveBeenCalledTimes(1);
    expect(mocks.queryMock).not.toHaveBeenCalled();
  });

  it("isolates poison-pill transfers and slow BYOS buckets in runReaperSweep (C-3)", async () => {
    const deletedTransferIds: string[] = [];

    mocks.queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("WITH ranked_candidates AS")) {
        return {
          rows: [
            {
              id: "transfer-poison",
              chunk_count: 1,
              storage_org_id: null,
              status: "expired",
            },
            {
              id: "transfer-byos-err-1",
              chunk_count: 1,
              storage_org_id: "byos-broken-org",
              status: "expired",
            },
            {
              id: "transfer-slow-byos",
              chunk_count: 1,
              storage_org_id: "byos-hanging-org",
              status: "expired",
            },
            {
              id: "transfer-healthy-1",
              chunk_count: 1,
              storage_org_id: null,
              status: "expired",
            },
            {
              id: "transfer-healthy-2",
              chunk_count: 1,
              storage_org_id: null,
              status: "expired",
            },
            {
              id: "transfer-byos-err-2",
              chunk_count: 1,
              storage_org_id: "byos-broken-org",
              status: "expired",
            },
          ],
          rowCount: 6,
        };
      }
      if (sql.includes("DELETE FROM rate_limits")) {
        return { rows: [], rowCount: 3 };
      }
      return { rows: [], rowCount: 0 };
    });

    mocks.withTransactionMock.mockImplementation(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const fakeClient = {
          query: vi.fn().mockResolvedValue({ rows: [{ id: "ok" }], rowCount: 1 }),
        };
        return fn(fakeClient);
      },
    );

    mocks.deleteTransferPrefixObjectsMock.mockImplementation(
      async (transferId: string) => {
        deletedTransferIds.push(transferId);
        if (transferId === "transfer-byos-err-1") {
          throw new Error("unreachable BYOS endpoint");
        }
        if (transferId === "transfer-poison") {
          await new Promise((resolve) => setTimeout(resolve, 10));
          throw new Error("corrupt S3 key metadata");
        }
        if (transferId === "transfer-slow-byos") {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
        return 1;
      },
    );

    const summary = await runReaperSweep({ storageDeleteTimeoutMs: 30 });

    expect(summary.ok).toBe(true);
    expect(summary.purged_count).toBe(2);
    expect(summary.expired_purged).toBe(2);
    expect(summary.failed_count).toBe(4);
    expect(summary.rate_limits_purged).toBe(3);
    // Second transfer in the failed BYOS bucket was circuit-broken without calling S3.
    expect(deletedTransferIds).toContain("transfer-healthy-1");
    expect(deletedTransferIds).toContain("transfer-healthy-2");
    expect(deletedTransferIds).not.toContain("transfer-byos-err-2");
  });

  it("attaches a pool error listener, bounds timeouts, and destroys client if ROLLBACK fails (C-4)", async () => {
    const actualDb = await vi.importActual<typeof import("@/lib/db")>(
      "@/lib/db",
    );

    expect(actualDb.resolveDatabaseStatementTimeoutMs({})).toBe(30_000);
    expect(
      actualDb.resolveDatabaseStatementTimeoutMs({
        DATABASE_STATEMENT_TIMEOUT_MS: "50",
      }),
    ).toBe(1_000);
    expect(
      actualDb.resolveDatabaseStatementTimeoutMs({
        DATABASE_STATEMENT_TIMEOUT_MS: "999999",
      }),
    ).toBe(120_000);

    expect(actualDb.resolveDatabaseIdleInTxTimeoutMs({})).toBe(15_000);
    expect(
      actualDb.resolveDatabaseIdleInTxTimeoutMs({
        DATABASE_IDLE_IN_TX_TIMEOUT_MS: "100",
      }),
    ).toBe(1_000);
    expect(
      actualDb.resolveDatabaseIdleInTxTimeoutMs({
        DATABASE_IDLE_IN_TX_TIMEOUT_MS: "999999",
      }),
    ).toBe(60_000);

    globalThis.__gatewardPgPool = undefined;
    const pool = actualDb.getPool();
    expect(pool.listenerCount("error")).toBeGreaterThanOrEqual(1);
    expect(() =>
      pool.emit("error", new Error("simulated idle client error")),
    ).not.toThrow();
    await actualDb.closePool();

    const releaseSpy = vi.fn();
    const rollbackFailClient = {
      query: vi.fn(async (sql: string) => {
        if (sql === "ROLLBACK") {
          throw new Error("socket closed during rollback");
        }
        return { rows: [], rowCount: 0 };
      }),
      release: releaseSpy,
    };

    globalThis.__gatewardPgPool = {
      connect: vi.fn().mockResolvedValue(rollbackFailClient),
      end: vi.fn().mockResolvedValue(undefined),
    } as unknown as typeof globalThis.__gatewardPgPool;

    await expect(
      actualDb.withTransaction(async () => {
        throw new Error("tx body error");
      }),
    ).rejects.toThrow("tx body error");
    expect(releaseSpy).toHaveBeenCalledWith(true);

    const releaseOkSpy = vi.fn();
    const rollbackOkClient = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: releaseOkSpy,
    };
    globalThis.__gatewardPgPool = {
      connect: vi.fn().mockResolvedValue(rollbackOkClient),
      end: vi.fn().mockResolvedValue(undefined),
    } as unknown as typeof globalThis.__gatewardPgPool;

    await expect(
      actualDb.withTransaction(async () => {
        throw new Error("clean rollback error");
      }),
    ).rejects.toThrow("clean rollback error");
    expect(releaseOkSpy).toHaveBeenCalledWith(undefined);
  });

  it("locks dropboxes before dropbox_checklist_slots in POST /api/dropboxes/[id]/complete (H-1)", async () => {
    const dropboxId = "11111111-1111-4111-8111-111111111111";
    const transferUuid = "22222222-2222-4222-8222-222222222222";
    const slotId = "33333333-3333-4333-8333-333333333333";
    const ownerId = "44444444-4444-4444-8444-444444444444";

    const txSqlOrder: string[] = [];

    mocks.enforceIpRateLimitMock.mockResolvedValue(null);
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          chunk_count: 1,
          total_size_bytes: "64",
          storage_org_id: null,
          organization_id: null,
          checklist_slot_id: slotId,
        },
      ],
      rowCount: 1,
    });
    mocks.verifyTransferChunksInStorageMock.mockResolvedValueOnce({
      ok: true,
      chunks: [{ chunkIndex: 0, sizeBytes: 92, etag: "etag-0" }],
      missingChunks: [],
      mismatchedChunks: [],
      extraChunks: [],
    });

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const client = {
          query: vi.fn(async (sql: string) => {
            txSqlOrder.push(sql);
            if (sql.includes("FROM dropboxes") && sql.includes("FOR UPDATE")) {
              return {
                rows: [
                  {
                    id: dropboxId,
                    owner_id: ownerId,
                    organization_id: null,
                    quorum_threshold: null,
                    submission_count: 0,
                    max_submissions: 5,
                  },
                ],
                rowCount: 1,
              };
            }
            if (
              sql.includes("FROM dropbox_checklist_slots") &&
              sql.includes("FOR UPDATE")
            ) {
              return {
                rows: [{ id: slotId, status: "pending" }],
                rowCount: 1,
              };
            }
            if (sql.includes("FROM user_keys")) {
              return { rows: [{ version: 1 }], rowCount: 1 };
            }
            if (sql.includes("UPDATE transfers")) {
              return {
                rows: [
                  {
                    id: transferUuid,
                    expires_at: new Date("2026-12-04T00:00:00.000Z"),
                  },
                ],
                rowCount: 1,
              };
            }
            if (sql.includes("AS remaining_required")) {
              return { rows: [{ remaining_required: 0 }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
          }),
        };
        return fn(client);
      },
    );

    const res = await dropboxCompletePost(
      new Request(`https://gateward.dev/api/dropboxes/${dropboxId}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          transfer_uuid: transferUuid,
          ephemeral_public_key: encodeBase64Url(new Uint8Array(32).fill(1)),
          wrapped_mtk: encodeBase64Url(new Uint8Array(60).fill(2)),
          encrypted_metadata: encodeBase64Url(new Uint8Array(40).fill(3)),
        }),
      }),
      { params: Promise.resolve({ id: dropboxId }) },
    );

    expect(res.status).toBe(200);
    const dropboxLockIdx = txSqlOrder.findIndex(
      (sql) => sql.includes("FROM dropboxes") && sql.includes("FOR UPDATE"),
    );
    const slotLockIdx = txSqlOrder.findIndex(
      (sql) =>
        sql.includes("FROM dropbox_checklist_slots") &&
        sql.includes("FOR UPDATE"),
    );
    expect(dropboxLockIdx).toBeGreaterThanOrEqual(0);
    expect(slotLockIdx).toBeGreaterThan(dropboxLockIdx);
  });
});
