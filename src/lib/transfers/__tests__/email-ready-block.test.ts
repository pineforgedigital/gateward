import { describe, expect, it } from "vitest";
import {
  buildFileRequestEmailReadyBlock,
  buildRoomEmailReadyBlock,
  buildTransferEmailReadyBlock,
  formatEmailReadyExpiry,
  formatExpirationPreview,
} from "@/lib/transfers/email-ready-block";

describe("Email-Ready Secure Block formatter", () => {
  it("formats ISO expiration timestamps cleanly in UTC with safe fallback", () => {
    expect(formatEmailReadyExpiry("2026-12-04T17:05:00.000Z")).toBe(
      "Dec 4, 2026, 17:05 UTC",
    );
    expect(formatEmailReadyExpiry("not-a-date")).toBe("Upon expiration");
  });

  it("formats outbound transfer snippets with burn-after-view and separate-channel passcode note", () => {
    const block = buildTransferEmailReadyBlock({
      shareUrl:
        "https://gateward.dev/d/11111111-1111-4111-8111-111111111111#secretKey123",
      expiresAt: "2026-12-04T17:05:00.000Z",
      burnAfterView: true,
      pinProtected: true,
    });

    expect(block).toContain(
      "https://gateward.dev/d/11111111-1111-4111-8111-111111111111#secretKey123",
    );
    expect(block).toContain("Link expires: Dec 4, 2026, 17:05 UTC");
    expect(block).toContain("Deletes automatically after 1 view");
    expect(block).toContain("I will share the passcode separately");
    expect(block).toContain("no account required");
  });

  it("omits passcode guidance when transfer is not PIN-protected", () => {
    const block = buildTransferEmailReadyBlock({
      shareUrl:
        "https://gateward.dev/d/22222222-2222-4222-8222-222222222222#key456",
      expiresAt: "2026-12-05T08:30:00.000Z",
      burnAfterView: false,
      pinProtected: false,
    });

    expect(block).toContain("Available until expiration");
    expect(block).not.toContain("Passcode:");
  });

  it("formats File Request snippets with sanitized title, org context, size cap, and capped checklist summary", () => {
    const block = buildFileRequestEmailReadyBlock({
      title: "2026 Tax Return\r\nIntake",
      shareUrl: "https://gateward.dev/u/33333333-3333-4333-8333-333333333333",
      expiresAt: "2026-12-10T20:00:00.000Z",
      maxSizeBytes: 50 * 1024 * 1024,
      organizationName: "Acme Advisory",
      checklistLabels: [
        "W-2 Form",
        "1099-NEC",
        "Photo ID",
        "Bank Statement",
        "Prior Return",
        "Mortgage 1098",
        "Brokerage 1099-B",
        "Charitable Receipts",
        "K-1 Schedule",
      ],
    });

    expect(block).toContain(
      'send files for "2026 Tax Return Intake" for Acme Advisory',
    );
    expect(block).toContain(
      "https://gateward.dev/u/33333333-3333-4333-8333-333333333333",
    );
    expect(block).toContain("Link expires: Dec 10, 2026, 20:00 UTC");
    expect(block).toContain("Max upload size: 50.0 MiB");
    expect(block).toContain(
      "Requested items: W-2 Form, 1099-NEC, Photo ID, Bank Statement, Prior Return, Mortgage 1098, Brokerage 1099-B, Charitable Receipts, and 1 more",
    );
    expect(block).not.toContain("\r");
  });

  it("formats Client Room share blocks with duration, sanitized title, and optional passcode note", () => {
    const block = buildRoomEmailReadyBlock({
      title: "Q4 Audit\r\nRoom",
      shareUrl:
        "https://gateward.dev/r/44444444-4444-4444-8444-444444444444#roomKey123",
      ttlSeconds: 259_200,
      pinProtected: true,
    });

    expect(block).toContain('Client Room for "Q4 Audit Room"');
    expect(block).toContain(
      "https://gateward.dev/r/44444444-4444-4444-8444-444444444444#roomKey123",
    );
    expect(block).toContain("Room availability: 3 days");
    expect(block).toContain("I will share the passcode separately");
    expect(block).not.toContain("—");
  });

  it("formats local/timezone expiration previews cleanly for Today, Tomorrow, and future dates", () => {
    const nowMs = Date.UTC(2026, 11, 14, 15, 0, 0);
    expect(
      formatExpirationPreview(3600, nowMs, { timeZone: "UTC" }),
    ).toBe("Expires Today at 4:00 PM");
    expect(
      formatExpirationPreview(86_400, nowMs, {
        burnAfterView: true,
        timeZone: "UTC",
      }),
    ).toBe("Deletes after 1st view (or expires Tomorrow at 3:00 PM)");
    expect(
      formatExpirationPreview(604_800, nowMs, { timeZone: "UTC" }),
    ).toBe("Expires Dec 21, 3:00 PM");
  });
});
