import { describe, expect, it } from "vitest";
import { renderExpiryReminderEmail } from "@/lib/email/templates";
import {
  evaluateChecklistChaseState,
  filterValidChaseOffsetsForTtl,
  isDropboxReminderEligible,
  isTransferReminderEligible,
  MIN_REMINDER_LEAD_SECONDS,
  validateDropboxReminderSchedule,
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

  it("validates multi-checkpoint Auto-Chase schedules with Guardrail 1 (15m minimum lead time)", () => {
    expect(filterValidChaseOffsetsForTtl([48, 24, 6, 4], 86400)).toEqual([
      6, 4,
    ]);
    expect(filterValidChaseOffsetsForTtl([48, 24, 4], 7 * 86400)).toEqual([
      48, 24, 4,
    ]);

    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "  Client@Example.COM ",
        reminderOffsetsHours: [4, 48, 24, 24],
        ttlSeconds: 7 * 86400,
      }),
    ).toEqual({
      ok: true,
      enabled: true,
      email: "client@example.com",
      offsetsHours: [48, 24, 4],
    });

    // Legacy single-offset fallback still works cleanly
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        legacyOffsetHours: 6,
        ttlSeconds: 86400,
      }),
    ).toEqual({
      ok: true,
      enabled: true,
      email: "client@example.com",
      offsetsHours: [6],
    });

    // Rejects unsupported offsets and mismatched email/checkpoint pairs
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        reminderOffsetsHours: [12],
        ttlSeconds: 7 * 86400,
      }).ok,
    ).toBe(false);
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        reminderOffsetsHours: [],
        ttlSeconds: 7 * 86400,
      }).ok,
    ).toBe(false);

    // Guardrail 1: rejects checkpoints in the past or within 15 minutes of creation
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        reminderOffsetsHours: [48],
        ttlSeconds: 86400,
      }).ok,
    ).toBe(false);
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        reminderOffsetsHours: [24],
        ttlSeconds: 86400,
      }).ok,
    ).toBe(false);
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        reminderOffsetsHours: [4],
        ttlSeconds: 4 * 3600 + MIN_REMINDER_LEAD_SECONDS - 60,
      }).ok,
    ).toBe(false);
    expect(
      validateDropboxReminderSchedule({
        reminderEmail: "client@example.com",
        reminderOffsetsHours: [4],
        ttlSeconds: 4 * 3600 + MIN_REMINDER_LEAD_SECONDS,
      }).ok,
    ).toBe(true);
  });

  it("evaluates checklist chase decisions (send, suppress_fulfilled, skip_paused, cancel_inactive)", () => {
    const now = new Date("2026-11-29T12:00:00.000Z");
    const future = new Date("2026-11-30T12:00:00.000Z");
    const past = new Date("2026-11-29T11:00:00.000Z");

    expect(
      evaluateChecklistChaseState(
        {
          dropboxStatus: "active",
          expiresAt: future,
          reminderEmail: "client@example.com",
          chasePausedAt: null,
          chaseCancelledAt: null,
          hasChecklist: true,
          remainingRequiredSlots: 2,
          submissionCount: 1,
        },
        now,
      ),
    ).toBe("send");

    expect(
      evaluateChecklistChaseState(
        {
          dropboxStatus: "active",
          expiresAt: future,
          reminderEmail: "client@example.com",
          chasePausedAt: null,
          chaseCancelledAt: null,
          hasChecklist: true,
          remainingRequiredSlots: 0,
          submissionCount: 2,
        },
        now,
      ),
    ).toBe("suppress_fulfilled");

    expect(
      evaluateChecklistChaseState(
        {
          dropboxStatus: "active",
          expiresAt: future,
          reminderEmail: "client@example.com",
          chasePausedAt: new Date("2026-11-29T10:00:00.000Z"),
          chaseCancelledAt: null,
          hasChecklist: true,
          remainingRequiredSlots: 2,
          submissionCount: 0,
        },
        now,
      ),
    ).toBe("skip_paused");

    expect(
      evaluateChecklistChaseState(
        {
          dropboxStatus: "closed",
          expiresAt: future,
          reminderEmail: "client@example.com",
          chasePausedAt: null,
          chaseCancelledAt: null,
          hasChecklist: true,
          remainingRequiredSlots: 2,
          submissionCount: 0,
        },
        now,
      ),
    ).toBe("cancel_inactive");

    expect(
      evaluateChecklistChaseState(
        {
          dropboxStatus: "active",
          expiresAt: past,
          reminderEmail: "client@example.com",
          chasePausedAt: null,
          chaseCancelledAt: null,
          hasChecklist: false,
          remainingRequiredSlots: 0,
          submissionCount: 0,
        },
        now,
      ),
    ).toBe("cancel_inactive");

    expect(
      evaluateChecklistChaseState(
        {
          dropboxStatus: "active",
          expiresAt: future,
          reminderEmail: "client@example.com",
          chasePausedAt: null,
          chaseCancelledAt: null,
          hasChecklist: false,
          remainingRequiredSlots: 0,
          submissionCount: 1,
        },
        now,
      ),
    ).toBe("suppress_fulfilled");
  });

  it("renders checklist Auto-Chase reminder emails with structural counts only and zero PII", () => {
    const email = renderExpiryReminderEmail({
      to: "client@example.com",
      targetKind: "dropbox",
      targetUrl: "https://gateward.dev/u/22222222-2222-4222-8222-222222222222",
      expiresAtIso: "2026-11-30T18:00:00.000Z",
      checklistProgress: {
        remainingRequired: 2,
        totalRequired: 5,
        checkpointHours: 24,
        hasMoreReminders: true,
      },
    });

    expect(email.subject).toContain("2 of 5 requested items remaining");
    expect(email.html).toContain("2 of 5 requested items remaining");
    expect(email.text).toContain("2 of 5 required items remaining");
    expect(email.html).toContain(
      "https://gateward.dev/u/22222222-2222-4222-8222-222222222222",
    );
    expect(email.html).not.toContain("W-2");
    expect(email.html).not.toContain(".pdf");
  });
});
