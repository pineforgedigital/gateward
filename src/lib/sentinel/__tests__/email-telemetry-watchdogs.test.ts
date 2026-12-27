import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  getDirectEmailSent24hCountMock: vi.fn(),
  checkDefaultStorageHealthMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  getPool: () => ({ totalCount: 4, idleCount: 2, waitingCount: 0 }),
  resolveDatabasePoolMax: () => 20,
  query: mocks.queryMock,
}));

vi.mock("@/lib/email/mailer", () => ({
  getDirectEmailSent24hCount: mocks.getDirectEmailSent24hCountMock,
  resolveResendApiConfig: () => ({ apiKey: "re_test", from: "noreply@gateward.dev" }),
}));

vi.mock("@/lib/storage/s3", () => ({
  checkDefaultStorageHealth: mocks.checkDefaultStorageHealthMock,
}));

vi.mock("@/lib/status/public-status", () => ({
  isEmailDeliveryConfigured: () => true,
}));

import { collectSentinelHealthSnapshot } from "@/lib/sentinel/watchdogs";

describe("sentinel/watchdogs emailSent24h aggregation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkDefaultStorageHealthMock.mockResolvedValue(true);
    mocks.getDirectEmailSent24hCountMock.mockReturnValue(3);
  });

  it("sums completed email.send jobs with max(DB direct bucket, in-memory direct counter)", async () => {
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ ok: 1 }] }) // SELECT 1
      .mockResolvedValueOnce({ rows: [{ active_bytes: "1024", unpurged_count: 0 }] }) // transfers
      .mockResolvedValueOnce({
        rows: [
          {
            email_sent_24h: 12,
            email_failed_24h: 0,
            email_dead_letter_24h: 0,
            pending_count: 0,
            failed_count: 0,
            dead_letter_count: 0,
            overdue_count: 0,
            last_completed_at: null,
            direct_email_sent_24h: 9,
          },
        ],
      }) // background_jobs + direct telemetry bucket
      .mockResolvedValueOnce({
        rows: [{ pending_24h: 0, failed_24h: 0, dead_letter_24h: 0 }],
      }) // webhooks
      .mockResolvedValueOnce({ rows: [{ events_24h: 0 }] }); // billing

    const snapshot = await collectSentinelHealthSnapshot({
      NODE_ENV: "production",
      SENTINEL_EMAIL_DAILY_QUOTA: "100",
    });

    const emailCheck = snapshot.checks.find((c) => c.id === "email_quota");
    expect(emailCheck).toBeDefined();
    // 12 queued + max(9 DB bucket, 3 in-memory) = 21
    expect(emailCheck?.metrics.sent_24h).toBe(21);
    expect(emailCheck?.summary).toContain("21/100");
  });

  it("uses the higher in-memory direct count when DB bucket lags behind", async () => {
    mocks.getDirectEmailSent24hCountMock.mockReturnValue(14);
    mocks.queryMock
      .mockResolvedValueOnce({ rows: [{ ok: 1 }] })
      .mockResolvedValueOnce({ rows: [{ active_bytes: "0", unpurged_count: 0 }] })
      .mockResolvedValueOnce({
        rows: [
          {
            email_sent_24h: 5,
            email_failed_24h: 0,
            email_dead_letter_24h: 0,
            pending_count: 0,
            failed_count: 0,
            dead_letter_count: 0,
            overdue_count: 0,
            last_completed_at: null,
            direct_email_sent_24h: 2,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ pending_24h: 0, failed_24h: 0, dead_letter_24h: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ events_24h: 0 }] });

    const snapshot = await collectSentinelHealthSnapshot({
      NODE_ENV: "production",
      SENTINEL_EMAIL_DAILY_QUOTA: "100",
    });

    const emailCheck = snapshot.checks.find((c) => c.id === "email_quota");
    // 5 queued + max(2 DB bucket, 14 in-memory) = 19
    expect(emailCheck?.metrics.sent_24h).toBe(19);
  });
});
