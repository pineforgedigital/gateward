import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  pickAccessibleButtonTextColor,
  renderContactDropNotificationEmail,
  renderDropboxInviteEmail,
  renderDropboxSubmissionNotificationEmail,
  renderEmailChangeVerificationEmail,
  renderExpiryReminderEmail,
  renderOrgInviteEmail,
  renderPasswordResetEmail,
  renderRevealOtpEmail,
  renderRoomItemNotificationEmail,
  renderSplitKeyHandoffEmail,
  renderTransferViewedNotificationEmail,
} from "@/lib/email/templates";

const LEGACY_DARK_COLORS = ["#09090B", "#111114", "#18181B", "#27272A"];

function assertCrispLightHtml(html: string) {
  expect(html).toContain("#F7F9FC");
  expect(html).toContain("#FFFFFF");
  expect(html).toContain("#0A2540");
  for (const hex of LEGACY_DARK_COLORS) {
    expect(html.toUpperCase()).not.toContain(hex);
  }
}

describe("email templates, Crisp Light styling & XSS escaping", () => {
  it("escapes HTML special characters cleanly", () => {
    expect(escapeHtml(`<script>alert("x&y='1'")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&amp;y=&#39;1&#39;&quot;)&lt;/script&gt;",
    );
  });

  it("picks high-contrast button text color from custom org accent luminance", () => {
    expect(pickAccessibleButtonTextColor("#4F46E5")).toBe("#FFFFFF");
    expect(pickAccessibleButtonTextColor("#0F766E")).toBe("#FFFFFF");
    expect(pickAccessibleButtonTextColor("#FACC15")).toBe("#0A2540");
    expect(pickAccessibleButtonTextColor("#67E8F9")).toBe("#0A2540");
  });

  it("escapes orgName and senderEmail and sanitizes accent hex in email handoff", () => {
    const msg = renderSplitKeyHandoffEmail({
      to: "client@example.com",
      handoffUrl:
        "https://gateward.dev/d/11111111-2222-4333-8444-555555555555#KeyABase64UrlValue",
      senderEmail: `alice+"><img src=x>@example.com`,
      orgName: `<script>alert(1)</script> Advisory`,
      brandAccentHex: "red;background:url(javascript:alert(1))",
      expiresAtIso: "2026-12-01T12:00:00.000Z",
      burnAfterView: true,
      pinRequired: true,
    });

    assertCrispLightHtml(msg.html);
    expect(msg.html).not.toContain("<script>");
    expect(msg.html).not.toContain("<img src=x>");
    expect(msg.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Advisory");
    expect(msg.html).toContain("#4F46E5");
    expect(msg.html).toContain(
      "https://gateward.dev/d/11111111-2222-4333-8444-555555555555#KeyABase64UrlValue",
    );
    expect(msg.text).toContain("Deletes immediately after viewing");
  });

  it("renders Crisp Light Contact Drop, OTP, and Org Invite emails without key leaks", () => {
    const contactMsg = renderContactDropNotificationEmail({
      to: "bob@example.com",
      inboxUrl: "https://gateward.dev/app/contacts",
      senderEmail: "alice@example.com",
      orgName: "Acme Advisory",
      brandAccentHex: "#FACC15",
      expiresAtIso: "2026-12-01T12:00:00.000Z",
      burnAfterView: false,
    });
    assertCrispLightHtml(contactMsg.html);
    expect(contactMsg.html).toContain("#FACC15");
    expect(contactMsg.html).toContain("color:#0A2540");
    expect(contactMsg.html).toContain("https://gateward.dev/app/contacts");
    expect(contactMsg.html).not.toContain("#Key");
    expect(contactMsg.text).toContain("No decryption keys");

    const otpMsg = renderRevealOtpEmail({
      to: "client@example.com",
      otpCode: "482910",
      orgName: "Acme Advisory",
      brandAccentHex: "#0F766E",
    });
    assertCrispLightHtml(otpMsg.html);
    expect(otpMsg.subject).toContain("482910");
    expect(otpMsg.html).toContain("482910");
    expect(otpMsg.text).toContain("482910");
    expect(otpMsg.html).toContain("10 minutes");

    const inviteMsg = renderOrgInviteEmail({
      to: "partner@example.com",
      organizationName: "Acme Advisory",
      inviterEmail: "lead@example.com",
      role: "member",
      teamUrl: "https://gateward.dev/app/team",
      brandAccentHex: "#0F766E",
    });
    assertCrispLightHtml(inviteMsg.html);
    expect(inviteMsg.html).toContain("Acme Advisory");
  });

  it("renders Crisp Light security, activity, reminder, and dropbox invite emails without PII", () => {
    const resetMsg = renderPasswordResetEmail({
      to: "user@example.com",
      resetUrl: "https://gateward.dev/reset-password#SecretResetToken123",
    });
    assertCrispLightHtml(resetMsg.html);
    expect(resetMsg.html).toContain(
      "https://gateward.dev/reset-password#SecretResetToken123",
    );
    expect(resetMsg.text).toContain("fresh identity keypair");

    const emailMsg = renderEmailChangeVerificationEmail({
      to: `alice+"><img src=x>@example.com`,
      verifyUrl: "https://gateward.dev/verify-email#EmailVerifyToken123",
    });
    assertCrispLightHtml(emailMsg.html);
    expect(emailMsg.html).not.toContain("<img src=x>");

    const viewedMsg = renderTransferViewedNotificationEmail({
      to: "sender@example.com",
      dashboardUrl: "https://gateward.dev/app",
      transferId: "11111111-2222-4333-8444-555555555555",
      burnAfterView: true,
    });
    assertCrispLightHtml(viewedMsg.html);

    const dropboxSubMsg = renderDropboxSubmissionNotificationEmail({
      to: "owner@example.com",
      dropboxesUrl: "https://gateward.dev/app/dropboxes",
      dropboxTitle: "Tax Return Upload",
    });
    assertCrispLightHtml(dropboxSubMsg.html);

    const roomMsg = renderRoomItemNotificationEmail({
      to: "host@example.com",
      roomsUrl: "https://gateward.dev/app/rooms",
      itemKind: "file",
    });
    assertCrispLightHtml(roomMsg.html);

    const reminderMsg = renderExpiryReminderEmail({
      to: "client@example.com",
      targetKind: "transfer",
      targetUrl: "https://gateward.dev/d/11111111-2222-4333-8444-555555555555",
      expiresAtIso: "2026-12-01T12:00:00.000Z",
    });
    assertCrispLightHtml(reminderMsg.html);
    expect(reminderMsg.html).not.toContain("#fragment");
    expect(reminderMsg.text).not.toContain("#");

    const boxInviteMsg = renderDropboxInviteEmail({
      to: "client@example.com",
      dropboxUrl: "https://gateward.dev/u/11111111-2222-4333-8444-555555555555",
      dropboxTitle: "Q4 Records",
      senderEmail: "cpa@example.com",
      expiresAtIso: "2026-12-01T12:00:00.000Z",
      customNote: "Please upload PDF copies.",
    });
    assertCrispLightHtml(boxInviteMsg.html);

    expect(() =>
      renderPasswordResetEmail({
        to: "user@example.com",
        resetUrl: "javascript:alert(1)",
      }),
    ).toThrow();
  });
});
