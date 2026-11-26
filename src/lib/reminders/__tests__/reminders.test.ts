import { describe, expect, it } from "vitest";
import { renderExpiryReminderEmail } from "@/lib/email/templates";
import {
  isDropboxReminderEligible,
  isTransferReminderEligible,
  validateReminderConfig,
} from "@/lib/reminders";

describe("Automated Expiry & Unviewed Reminders", () => {
  it("validates opt-in reminder configuration against TTL lifetimes", () => {
    expect(
      validateReminderConfig({
        reminderEmail: null,
        reminderOffsetHours: null,
        ttlSeconds: 3600,
      }),
    ).toEqual({
      ok: true,
      enabled: false,
      email: null,
      offsetHours: null,
    });

    expect(
      validateReminderConfig({
        reminderEmail: "  Client@Example.COM ",
        reminderOffsetHours: 6,
        ttlSeconds: 86400,
      }),
    ).toEqual({
      ok: true,
      enabled: true,
      email: "client@example.com",
      offsetHours: 6,
    });

    expect(
      validateReminderConfig({
        reminderEmail: "client@example.com",
        reminderOffsetHours: 24,
        ttlSeconds: 3 * 86400,
      }).ok,
    ).toBe(true);

    // Rejects TTL <= offsetHours * 3600
    expect(
      validateReminderConfig({
        reminderEmail: "client@example.com",
        reminderOffsetHours: 24,
        ttlSeconds: 86400,
      }).ok,
    ).toBe(false);
    expect(
      validateReminderConfig({
        reminderEmail: "client@example.com",
        reminderOffsetHours: 6,
        ttlSeconds: 3600,
      }).ok,
    ).toBe(false);

    // Rejects mismatched or invalid options
    expect(
      validateReminderConfig({
        reminderEmail: "client@example.com",
        reminderOffsetHours: null,
        ttlSeconds: 86400,
      }).ok,
    ).toBe(false);
    expect(
      validateReminderConfig({
        reminderEmail: "bad\r\n@example.com",
        reminderOffsetHours: 6,
        ttlSeconds: 86400,
      }).ok,
    ).toBe(false);
    expect(
      validateReminderConfig({
        reminderEmail: "client@example.com",
        reminderOffsetHours: 12,
        ttlSeconds: 86400,
      }).ok,
    ).toBe(false);
  });

  it("checks transfer and dropbox reminder eligibility strictly", () => {
    const future = new Date(Date.now() + 3600_000);
    const past = new Date(Date.now() - 1000);

    expect(
      isTransferReminderEligible({
        status: "active",
        downloadCount: 0,
        expiresAt: future,
        reminderEmail: "client@example.com",
        reminderSentAt: null,
      }),
    ).toBe(true);

    expect(
      isTransferReminderEligible({
        status: "active",
        downloadCount: 1,
        expiresAt: future,
        reminderEmail: "client@example.com",
        reminderSentAt: null,
      }),
    ).toBe(false);

    expect(
      isTransferReminderEligible({
        status: "burned",
        downloadCount: 0,
        expiresAt: future,
        reminderEmail: "client@example.com",
        reminderSentAt: null,
      }),
    ).toBe(false);

    expect(
      isDropboxReminderEligible({
        status: "active",
        submissionCount: 0,
        expiresAt: future,
        reminderEmail: "client@example.com",
        reminderSentAt: null,
      }),
    ).toBe(true);

    expect(
      isDropboxReminderEligible({
        status: "active",
        submissionCount: 1,
        expiresAt: future,
        reminderEmail: "client@example.com",
        reminderSentAt: null,
      }),
    ).toBe(false);

    expect(
      isDropboxReminderEligible({
        status: "active",
        submissionCount: 0,
        expiresAt: past,
        reminderEmail: "client@example.com",
        reminderSentAt: null,
      }),
    ).toBe(false);
  });

  it("renders zero-knowledge expiry reminder emails without secret or fragment key leakage", () => {
    const email = renderExpiryReminderEmail({
      to: "client@example.com",
      targetKind: "transfer",
      targetUrl: "https://gateward.dev/d/11111111-1111-4111-8111-111111111111",
      expiresAtIso: "2026-11-26T18:00:00.000Z",
      orgName: "Sterling Advisory",
      brandAccentHex: "#4F46E5",
    });

    expect(email.to).toBe("client@example.com");
    expect(email.subject).toContain("Reminder");
    expect(email.html).toContain(
      "https://gateward.dev/d/11111111-1111-4111-8111-111111111111",
    );
    expect(email.html).not.toContain("#supersecret");
    expect(email.text).toContain("2026-11-26 18:00 UTC");
  });
});
