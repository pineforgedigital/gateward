import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  pickAccessibleButtonTextColor,
  renderBetaFeedbackEmail,
  renderContactDropNotificationEmail,
  renderDropboxInviteEmail,
  renderDropboxSubmissionNotificationEmail,
  renderEmailChangeVerificationEmail,
  renderExpiryReminderEmail,
  renderOperatorAccountDeletedEmail,
  renderOperatorAccountRestoredEmail,
  renderOperatorAccountSuspendedEmail,
  renderOperatorAnnouncementEmail,
  renderOperatorEmailVerifiedEmail,
  renderOperatorPlanUpdatedEmail,
  renderOperatorSessionsRevokedEmail,
  renderOrgInviteEmail,
  renderPasswordResetEmail,
  renderRevealOtpEmail,
  renderRoomItemNotificationEmail,
  renderSplitKeyHandoffEmail,
  renderTransferViewedNotificationEmail,
  renderWelcomeAccountEmail,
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

  it("renders Crisp Light Sentinel operator user notification emails cleanly", () => {
    const deletedMsg = renderOperatorAccountDeletedEmail({
      to: "user@example.com",
      contactUrl: "https://gateward.dev/contact",
    });
    assertCrispLightHtml(deletedMsg.html);
    expect(deletedMsg.subject).toBe("Your Gateward account has been deleted");
    expect(deletedMsg.html).toContain("https://gateward.dev/contact");
    expect(deletedMsg.text).toContain("permanently deleted");

    const promotedMsg = renderOperatorPlanUpdatedEmail({
      to: "user@example.com",
      effectivePlanTier: "pro",
      overrideTier: "pro",
      expiresAt: "2026-12-31T23:59:00.000Z",
      billingUrl: "https://gateward.dev/app/billing",
    });
    assertCrispLightHtml(promotedMsg.html);
    expect(promotedMsg.subject).toBe(
      "Your Gateward plan has been updated to Pro",
    );
    expect(promotedMsg.html).toContain("2026-12-31 23:59 UTC");
    expect(promotedMsg.html).toContain("https://gateward.dev/app/billing");

    const clearedPlanMsg = renderOperatorPlanUpdatedEmail({
      to: "user@example.com",
      effectivePlanTier: "free",
      overrideTier: null,
      expiresAt: null,
      billingUrl: "https://gateward.dev/app/billing",
    });
    assertCrispLightHtml(clearedPlanMsg.html);
    expect(clearedPlanMsg.subject).toBe("Your Gateward plan has been updated");
    expect(clearedPlanMsg.text).toContain("standard Free plan");

    const suspendedMsg = renderOperatorAccountSuspendedEmail({
      to: "user@example.com",
      contactUrl: "https://gateward.dev/contact",
    });
    assertCrispLightHtml(suspendedMsg.html);
    expect(suspendedMsg.subject).toBe("Your Gateward account has been suspended");

    const restoredMsg = renderOperatorAccountRestoredEmail({
      to: "user@example.com",
      loginUrl: "https://gateward.dev/login",
    });
    assertCrispLightHtml(restoredMsg.html);
    expect(restoredMsg.subject).toBe("Your Gateward account has been restored");
    expect(restoredMsg.html).toContain("https://gateward.dev/login");

    const revokedMsg = renderOperatorSessionsRevokedEmail({
      to: "user@example.com",
      loginUrl: "https://gateward.dev/login",
    });
    assertCrispLightHtml(revokedMsg.html);
    expect(revokedMsg.subject).toBe("Your Gateward sessions were signed out");

    const verifiedMsg = renderOperatorEmailVerifiedEmail({
      to: "user@example.com",
      workspaceUrl: "https://gateward.dev/app",
    });
    assertCrispLightHtml(verifiedMsg.html);
    expect(verifiedMsg.subject).toBe(
      "Your Gateward email address has been verified",
    );
    expect(verifiedMsg.html).toContain("https://gateward.dev/app");
  });

  it("renders Crisp Light welcome email with escaped firstName and safe links", () => {
    const personalized = renderWelcomeAccountEmail({
      to: "alex@example.com",
      firstName: `<script>Alex</script>`,
      workspaceUrl: "https://gateward.dev/app",
      helpUrl: "https://gateward.dev/help",
    });
    assertCrispLightHtml(personalized.html);
    expect(personalized.subject).toBe("Welcome to Gateward");
    expect(personalized.html).not.toContain("<script>");
    expect(personalized.html).toContain("&lt;script&gt;Alex&lt;/script&gt;");
    expect(personalized.html).toContain("https://gateward.dev/app");
    expect(personalized.html).toContain("https://gateward.dev/help");
    expect(personalized.text).toContain("Recovery Key");

    const generic = renderWelcomeAccountEmail({
      to: "user@example.com",
      firstName: null,
      workspaceUrl: "https://gateward.dev/app",
      helpUrl: "https://gateward.dev/help",
    });
    expect(generic.html).toContain(">Welcome to Gateward<");
  });

  it("renders escaped Crisp Light beta feedback email with category, rating, and path", () => {
    const msg = renderBetaFeedbackEmail({
      to: "contact@gateward.dev",
      category: "bug",
      rating: 4,
      message: `Upload stalled on mobile <script>alert(1)</script>\nLine 2`,
      replyEmail: "beta@example.com",
      accountUserId: "user-123",
      accountPlanTier: "free",
      pagePath: "/app/send",
      submittedAtIso: "2026-12-15T17:00:00.000Z",
    });

    assertCrispLightHtml(msg.html);
    expect(msg.subject).toBe("[Gateward Beta] Bug report (4/5)");
    expect(msg.html).not.toContain("<script>");
    expect(msg.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;<br />Line 2");
    expect(msg.html).toContain("beta@example.com");
    expect(msg.html).toContain("/app/send");
    expect(msg.text).toContain("Rating: 4 / 5");
  });

  it("renders Crisp Light operator announcement email with escaped HTML paragraphs and CTA validation", () => {
    const msg = renderOperatorAnnouncementEmail({
      to: "cpa@example.com",
      category: "product_update",
      subject: "New Chrome Extension & Tax Checklist Tools",
      heading: "Gateward Beta Update <v1.1>",
      body: "Hello <script>alert(1)</script>\nSecond line in first paragraph.\n\nSecond paragraph is live now.",
      ctaLabel: "Open Workspace",
      ctaUrl: "https://gateward.dev/app",
    });

    assertCrispLightHtml(msg.html);
    expect(msg.subject).toBe("New Chrome Extension & Tax Checklist Tools");
    expect(msg.html).toContain("Product update");
    expect(msg.html).toContain("Gateward Beta Update &lt;v1.1&gt;");
    expect(msg.html).not.toContain("<script>");
    expect(msg.html).toContain(
      "Hello &lt;script&gt;alert(1)&lt;/script&gt;<br />Second line in first paragraph.",
    );
    expect(msg.html).toContain("Second paragraph is live now.");
    expect(msg.html).toContain("https://gateward.dev/app");
    expect(msg.html).toContain("Open Workspace");
    expect(msg.text).toContain("Open Workspace: https://gateward.dev/app");

    expect(() =>
      renderOperatorAnnouncementEmail({
        to: "cpa@example.com",
        category: "security",
        subject: "Unsafe URL test",
        body: "This should reject javascript URLs cleanly.",
        ctaLabel: "Bad link",
        ctaUrl: "javascript:alert(1)",
      }),
    ).toThrow();
  });
});
