import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  queryMock,
  withTransactionMock,
  insertGovernanceAuditEventMock,
  sendEmailMock,
  sendOperatorUserNotificationEmailMock,
  isEmailDeliveryConfiguredMock,
} = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  sendEmailMock: vi.fn(),
  sendOperatorUserNotificationEmailMock: vi.fn(),
  isEmailDeliveryConfiguredMock: vi.fn(() => true),
}));

vi.mock("@/lib/db", () => ({
  query: queryMock,
  withTransaction: withTransactionMock,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/email/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/mailer")>();
  return {
    ...actual,
    sendEmail: sendEmailMock,
  };
});

vi.mock("@/lib/email/notifications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/notifications")>();
  return {
    ...actual,
    sendOperatorUserNotificationEmail: sendOperatorUserNotificationEmailMock,
  };
});

vi.mock("@/lib/status/public-status", () => ({
  isEmailDeliveryConfigured: isEmailDeliveryConfiguredMock,
}));

import {
  getOperatorEmailBroadcastOverview,
  sendOperatorEmailBroadcast,
} from "@/lib/operator/announcements";
import { operatorEmailBroadcastSchema } from "@/lib/operator/validation";

describe("Gateward Sentinel email broadcast service & validation", () => {
  beforeEach(() => {
    queryMock.mockReset();
    withTransactionMock.mockReset();
    insertGovernanceAuditEventMock.mockReset();
    sendEmailMock.mockReset();
    sendOperatorUserNotificationEmailMock.mockReset();
    isEmailDeliveryConfiguredMock.mockReturnValue(true);

    withTransactionMock.mockImplementation(
      async (fn: (client: unknown) => Promise<unknown>) => fn({}),
    );
    insertGovernanceAuditEventMock.mockResolvedValue({
      id: "gov-1",
      seq: 1,
      eventHash: "abc",
    });
  });

  it("validates targeted audience selection, short test inputs, and CTA URL pairs", () => {
    const shortTest = operatorEmailBroadcastSchema.safeParse({
      audience: "verified_only",
      category: "announcement",
      subject: "Hi",
      body: "Test",
      test_only: true,
    });
    expect(shortTest.success).toBe(true);

    const missingUsers = operatorEmailBroadcastSchema.safeParse({
      audience: "selected",
      category: "announcement",
      subject: "Hello beta",
      body: "Testing targeted broadcast without users.",
      test_only: false,
      user_ids: [],
    });
    expect(missingUsers.success).toBe(false);

    const testOnlySelectedEmpty = operatorEmailBroadcastSchema.safeParse({
      audience: "selected",
      category: "announcement",
      subject: "Hello beta",
      body: "Test send to operator does not require user_ids.",
      test_only: true,
      user_ids: [],
    });
    expect(testOnlySelectedEmpty.success).toBe(true);

    const halfCta = operatorEmailBroadcastSchema.safeParse({
      audience: "all_active",
      category: "product_update",
      subject: "Update notes",
      body: "New features shipped this week.",
      cta_label: "Open Gateward",
      cta_url: "",
    });
    expect(halfCta.success).toBe(false);

    const unsafeCta = operatorEmailBroadcastSchema.safeParse({
      audience: "all_active",
      category: "product_update",
      subject: "Update notes",
      body: "New features shipped this week.",
      cta_label: "Open Gateward",
      cta_url: "javascript:alert(1)",
    });
    expect(unsafeCta.success).toBe(false);
  });

  it("sends [TEST] email directly via sendEmail without queueing or writing governance audit", async () => {
    sendEmailMock.mockResolvedValue(undefined);

    const parsed = operatorEmailBroadcastSchema.parse({
      audience: "all_active",
      category: "maintenance",
      subject: "Scheduled weekend check",
      body: "We are upgrading our Postgres cluster tonight.",
      test_only: true,
    });

    const result = await sendOperatorEmailBroadcast({
      input: parsed,
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      operatorEmail: "OPS@gateward.dev",
      ipHash: "iphash1234",
    });

    expect(result).toEqual({
      total_recipients: 1,
      delivered: 1,
      queued_for_retry: 0,
      failed: 0,
      sample_error: null,
    });
    expect(queryMock).not.toHaveBeenCalled();
    expect(insertGovernanceAuditEventMock).not.toHaveBeenCalled();
    expect(sendOperatorUserNotificationEmailMock).not.toHaveBeenCalled();
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const sentMsg = sendEmailMock.mock.calls[0]?.[0];
    expect(sentMsg.to).toBe("ops@gateward.dev");
    expect(sentMsg.subject).toBe("[TEST] Scheduled weekend check");
  });

  it("surfaces immediate sanitized error when test_only direct delivery fails", async () => {
    sendEmailMock.mockRejectedValue(
      new Error("Resend API email delivery failed (HTTP 403)."),
    );

    const parsed = operatorEmailBroadcastSchema.parse({
      audience: "verified_only",
      category: "announcement",
      subject: "Hi",
      body: "Test",
      test_only: true,
    });

    const result = await sendOperatorEmailBroadcast({
      input: parsed,
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      operatorEmail: "ops@gateward.dev",
      ipHash: "iphash1234",
    });

    expect(result).toEqual({
      total_recipients: 1,
      delivered: 0,
      queued_for_retry: 0,
      failed: 1,
      sample_error: "Resend API email delivery failed (HTTP 403).",
    });
    expect(insertGovernanceAuditEventMock).not.toHaveBeenCalled();
  });

  it("deduplicates recipients, aggregates delivered/queued/failed counts, and writes governance audit", async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [
          { email: "Alice@Example.com" },
          { email: "alice@example.com" },
          { email: "bob@example.com" },
          { email: "carol@example.com" },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ used_24h: 0 }] });

    sendOperatorUserNotificationEmailMock
      .mockResolvedValueOnce({ delivered: true, queuedForRetry: false, error: null })
      .mockResolvedValueOnce({
        delivered: false,
        queuedForRetry: true,
        error: "Rate limited",
      })
      .mockResolvedValueOnce({
        delivered: false,
        queuedForRetry: false,
        error: "SMTP timeout",
      });

    const parsed = operatorEmailBroadcastSchema.parse({
      audience: "verified_only",
      category: "product_update",
      subject: "Open Beta Tax Season Tools",
      body: "File Request checklists and Chrome extension v1.0.1 are live.",
      cta_label: "Open Workspace",
      cta_url: "https://gateward.dev/app",
      test_only: false,
    });

    const result = await sendOperatorEmailBroadcast({
      input: parsed,
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      operatorEmail: "ops@gateward.dev",
      ipHash: "iphash1234",
    });

    expect(result).toEqual({
      total_recipients: 3,
      delivered: 1,
      queued_for_retry: 1,
      failed: 1,
      sample_error: "Rate limited",
    });
    expect(insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "operator.settings_updated",
        metadata: expect.objectContaining({
          action: "email_broadcast",
          audience: "verified_only",
          category: "product_update",
          total_recipients: 3,
          delivered: 1,
          queued_for_retry: 1,
          failed: 1,
        }),
      }),
    );
  });

  it("returns audience counts, email diagnostics, and recent broadcasts for the Sentinel overview", async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            total_users: 42,
            active_users: 40,
            verified_active_users: 35,
            suspended_users: 2,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "gov-1",
            metadata_json: {
              action: "email_broadcast",
              audience: "verified_only",
              category: "announcement",
              subject: "Welcome to Open Beta",
              total_recipients: 35,
              delivered: 35,
              queued_for_retry: 0,
              failed: 0,
            },
            created_at: new Date("2026-12-15T12:00:00.000Z"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            queue_pending: 1,
            queue_failed: 0,
            queue_dead_letter: 0,
            queue_completed_24h: 12,
          },
        ],
      });

    const overview = await getOperatorEmailBroadcastOverview();
    expect(overview.counts.verified_active_users).toBe(35);
    expect(overview.email_configured).toBe(true);
    expect(overview.diagnostics.queue_pending).toBe(1);
    expect(overview.diagnostics.queue_completed_24h).toBe(12);
    expect(overview.recent_broadcasts).toHaveLength(1);
    expect(overview.recent_broadcasts[0]?.subject).toBe("Welcome to Open Beta");
  });

  it("queues broadcasts with >10 recipients onto background_jobs inside a single transaction", async () => {
    const txQueryMock = vi.fn().mockResolvedValue({ rows: [] });
    withTransactionMock.mockImplementationOnce(
      async (fn: (client: { query: typeof txQueryMock }) => Promise<unknown>) =>
        fn({ query: txQueryMock }),
    );
    queryMock
      .mockResolvedValueOnce({
        rows: Array.from({ length: 12 }, (_, idx) => ({
          email: `beta${idx + 1}@example.com`,
        })),
      })
      .mockResolvedValueOnce({ rows: [{ used_24h: 0 }] });

    const parsed = operatorEmailBroadcastSchema.parse({
      audience: "verified_only",
      category: "product_update",
      subject: "Beta maintenance window",
      body: "Scheduled upgrade will complete in under 2 minutes.",
      test_only: false,
    });

    const result = await sendOperatorEmailBroadcast({
      input: parsed,
      operatorUserId: "00000000-0000-4000-8000-000000000001",
      operatorEmail: "ops@gateward.dev",
      ipHash: "iphash1234",
    });

    expect(result).toEqual({
      total_recipients: 12,
      delivered: 0,
      queued_for_retry: 12,
      failed: 0,
      sample_error: null,
    });
    expect(sendOperatorUserNotificationEmailMock).not.toHaveBeenCalled();
    expect(txQueryMock).toHaveBeenCalledTimes(1);
    expect(String(txQueryMock.mock.calls[0]?.[0])).toContain(
      "INSERT INTO background_jobs",
    );
    expect(insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "operator.settings_updated",
        metadata: expect.objectContaining({
          action: "email_broadcast",
          total_recipients: 12,
          queued_for_retry: 12,
          dispatch_mode: "queued",
        }),
      }),
    );
  });

  it("rejects non-test broadcasts that exceed the remaining daily email quota", async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [
          { email: "one@example.com" },
          { email: "two@example.com" },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ used_24h: 99 }] });

    const parsed = operatorEmailBroadcastSchema.parse({
      audience: "verified_only",
      category: "product_update",
      subject: "Quota test broadcast",
      body: "Should be blocked because only 1 slot remains.",
      test_only: false,
    });

    await expect(
      sendOperatorEmailBroadcast({
        input: parsed,
        operatorUserId: "00000000-0000-4000-8000-000000000001",
        operatorEmail: "ops@gateward.dev",
        ipHash: "iphash1234",
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(sendOperatorUserNotificationEmailMock).not.toHaveBeenCalled();
  });
});
