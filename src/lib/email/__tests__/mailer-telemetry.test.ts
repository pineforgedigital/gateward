import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: dbMocks.queryMock,
}));

import {
  getDirectEmailSent24hCount,
  resetDirectEmailSentTrackerForTests,
  sendEmail,
} from "@/lib/email/mailer";

describe("email/mailer direct-email telemetry bucket persistence", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    resetDirectEmailSentTrackerForTests();
    process.env.RESEND_API_KEY = "re_telemetry_test_key";
    process.env.EMAIL_FROM = "Gateward <noreply@gateward.dev>";
    process.env.DATABASE_URL = "postgres://local:local@127.0.0.1:5432/gateward";
    dbMocks.queryMock.mockResolvedValue({ rowCount: 1, rows: [] });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "mail_1" }), { status: 200 }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    resetDirectEmailSentTrackerForTests();
  });

  it("upserts the hourly sentinel_telemetry_buckets row outside NODE_ENV=test", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";

    await sendEmail({
      to: "user@example.com",
      subject: "Security alert",
      text: "Body",
      html: "<p>Body</p>",
    });

    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(getDirectEmailSent24hCount()).toBe(1);
    expect(dbMocks.queryMock).toHaveBeenCalledTimes(1);
    const sql = String(dbMocks.queryMock.mock.calls[0]?.[0] ?? "");
    expect(sql).toContain("INSERT INTO sentinel_telemetry_buckets");
    expect(sql).toContain("'email_direct'");
    expect(sql).toContain("'email.direct_sent'");
    expect(sql).toContain("ON CONFLICT");
    expect(sql).toContain("event_count = sentinel_telemetry_buckets.event_count + 1");
  });

  it("swallows DB telemetry errors cleanly without failing sendEmail", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    dbMocks.queryMock.mockRejectedValueOnce(new Error("db unavailable"));

    await expect(
      sendEmail({
        to: "user@example.com",
        subject: "Security alert",
        text: "Body",
        html: "<p>Body</p>",
      }),
    ).resolves.toBeUndefined();

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(getDirectEmailSent24hCount()).toBe(1);
  });

  it("skips DB bucket upsert while running under NODE_ENV=test", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";

    await sendEmail({
      to: "user@example.com",
      subject: "Security alert",
      text: "Body",
      html: "<p>Body</p>",
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(getDirectEmailSent24hCount()).toBe(1);
    expect(dbMocks.queryMock).not.toHaveBeenCalled();
  });
});
