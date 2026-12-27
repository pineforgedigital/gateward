import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getSystemSettingsMock: vi.fn(),
  assertSafeWebhookTargetMock: vi.fn(),
  sendPinnedHttpRequestMock: vi.fn(),
  decryptWebhookSecretMock: vi.fn(),
  signWebhookPayloadMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/db/audit", () => ({
  insertAuditEvent: vi.fn(),
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: vi.fn(),
}));

vi.mock("@/lib/email/mailer", () => ({
  sendEmail: vi.fn(),
}));

vi.mock("@/lib/email/notifications", () => ({
  dispatchExpirySummaryNotification: vi.fn(),
}));

vi.mock("@/lib/operator/settings", () => ({
  getSystemSettings: mocks.getSystemSettingsMock,
}));

vi.mock("@/lib/security/ssrf", () => ({
  assertSafeWebhookTarget: mocks.assertSafeWebhookTargetMock,
  sendPinnedHttpRequest: mocks.sendPinnedHttpRequestMock,
}));

vi.mock("@/lib/sentinel/watchdogs", () => ({
  runSentinelSweep: vi.fn(),
}));

vi.mock("@/lib/storage/s3", () => ({
  deleteRoomItemPrefixObjects: vi.fn(),
  deleteRoomPrefixObjects: vi.fn(),
  deleteTransferPrefixObjects: vi.fn(),
}));

vi.mock("@/lib/webhooks/outbox", () => ({
  enqueueWebhookEvent: vi.fn(),
}));

vi.mock("@/lib/webhooks/secret-crypto", () => ({
  decryptWebhookSecret: mocks.decryptWebhookSecretMock,
}));

vi.mock("@/lib/webhooks/signing", async () => {
  const actual = await vi.importActual<typeof import("@/lib/webhooks/signing")>(
    "@/lib/webhooks/signing",
  );
  return {
    ...actual,
    signWebhookPayload: mocks.signWebhookPayloadMock,
  };
});

import {
  runReaperSweep,
  runWebhookDispatchBatch,
} from "@/lib/jobs/handlers";
import { MAX_WEBHOOK_ATTEMPTS } from "@/lib/webhooks/signing";

describe("jobs/handlers reliability & fencing hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSystemSettingsMock.mockResolvedValue({
      nonCriticalEmailsPaused: false,
    });
    mocks.queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    mocks.withTransactionMock.mockImplementation(
      async (fn: (client: { query: typeof mocks.queryMock }) => Promise<unknown>) =>
        fn({ query: mocks.queryMock }),
    );
    mocks.assertSafeWebhookTargetMock.mockResolvedValue({
      ok: true,
      normalizedUrl: "https://hooks.example.test/gateward",
      resolvedAddresses: ["93.184.216.34"],
    });
    mocks.decryptWebhookSecretMock.mockResolvedValue("whsec_test_secret");
    mocks.signWebhookPayloadMock.mockResolvedValue({
      timestamp: 1700000000,
      header: "t=1700000000,v1=deadbeef",
    });
  });

  it("runReaperSweep runs the overdue dropbox_reminder_schedules safety-net enqueue query", async () => {
    const summary = await runReaperSweep();
    expect(summary.ok).toBe(true);

    const executedSqls = mocks.queryMock.mock.calls.map((call) =>
      String(call[0] ?? ""),
    );
    const safetyNetSql = executedSqls.find(
      (sql) =>
        sql.includes("INSERT INTO background_jobs") &&
        sql.includes("FROM dropbox_reminder_schedules drs") &&
        sql.includes("'reminder.send'"),
    );

    expect(safetyNetSql).toBeDefined();
    expect(safetyNetSql).toContain("drs.status = 'pending'");
    expect(safetyNetSql).toContain("drs.scheduled_for <= NOW()");
    expect(safetyNetSql).toContain("NOT EXISTS");
    expect(safetyNetSql).toContain("bj.status IN ('pending', 'running', 'failed')");
  });

  it("fences delivered webhook outcome update with exact claimed attempt_count", async () => {
    const deliveryId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const clientQuery = vi
          .fn()
          .mockResolvedValueOnce({
            rows: [
              {
                delivery_id: deliveryId,
                webhook_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                event_type: "transfer.created",
                payload_json: { id: "evt_1" },
                attempt_count: 1,
                url: "https://hooks.example.test/gateward",
                secret_ciphertext: Buffer.from("cipher"),
              },
            ],
          })
          .mockResolvedValueOnce({ rowCount: 1 });
        return fn({ query: clientQuery });
      },
    );
    mocks.sendPinnedHttpRequestMock.mockResolvedValueOnce({
      status: 200,
      bodyBuffer: Buffer.from("ok"),
    });

    const summary = await runWebhookDispatchBatch();
    expect(summary).toEqual({
      ok: true,
      claimed: 1,
      delivered: 1,
      failed: 0,
      dead_letter: 0,
    });

    const updateCall = mocks.queryMock.mock.calls.find((call) =>
      String(call[0]).includes("UPDATE webhook_deliveries"),
    );
    expect(updateCall).toBeDefined();
    expect(String(updateCall?.[0])).toContain("status = 'delivered'");
    expect(String(updateCall?.[0])).toContain("AND attempt_count = $2");
    expect(updateCall?.[1]).toEqual([deliveryId, 2, 200]);
  });

  it("fences retry and dead_letter webhook updates with attempt_count so stale workers cannot overwrite newer attempts", async () => {
    const retryDeliveryId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const deadDeliveryId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => {
        const clientQuery = vi
          .fn()
          .mockResolvedValueOnce({
            rows: [
              {
                delivery_id: retryDeliveryId,
                webhook_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                event_type: "transfer.viewed",
                payload_json: { id: "evt_retry" },
                attempt_count: 0,
                url: "https://retry.example.test/hook",
                secret_ciphertext: Buffer.from("cipher"),
              },
              {
                delivery_id: deadDeliveryId,
                webhook_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                event_type: "transfer.burned",
                payload_json: { id: "evt_dead" },
                attempt_count: MAX_WEBHOOK_ATTEMPTS - 1,
                url: "https://dead.example.test/hook",
                secret_ciphertext: Buffer.from("cipher"),
              },
            ],
          })
          .mockResolvedValueOnce({ rowCount: 2 });
        return fn({ query: clientQuery });
      },
    );

    mocks.sendPinnedHttpRequestMock.mockResolvedValue({
      status: 503,
      bodyBuffer: Buffer.from("upstream down"),
    });

    const summary = await runWebhookDispatchBatch();
    expect(summary).toEqual({
      ok: true,
      claimed: 2,
      delivered: 0,
      failed: 1,
      dead_letter: 1,
    });

    const retryUpdate = mocks.queryMock.mock.calls.find(
      (call) =>
        String(call[0]).includes("UPDATE webhook_deliveries") &&
        (call[1] as unknown[])[0] === retryDeliveryId,
    );
    expect(retryUpdate).toBeDefined();
    expect(String(retryUpdate?.[0])).toContain("status = 'failed'");
    expect(String(retryUpdate?.[0])).toContain("AND attempt_count = $2");
    expect((retryUpdate?.[1] as unknown[])[1]).toBe(1);

    const deadUpdate = mocks.queryMock.mock.calls.find(
      (call) =>
        String(call[0]).includes("UPDATE webhook_deliveries") &&
        (call[1] as unknown[])[0] === deadDeliveryId,
    );
    expect(deadUpdate).toBeDefined();
    expect(String(deadUpdate?.[0])).toContain("status = 'dead_letter'");
    expect(String(deadUpdate?.[0])).toContain("AND attempt_count = $2");
    expect((deadUpdate?.[1] as unknown[])[1]).toBe(MAX_WEBHOOK_ATTEMPTS);
  });
});
