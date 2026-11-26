import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  renderContactDropNotificationEmail,
  renderEmailChangeVerificationEmail,
  renderPasswordResetEmail,
  renderRevealOtpEmail,
  renderSplitKeyHandoffEmail,
} from "@/lib/email/templates";

describe("email templates & XSS escaping", () => {
  it("escapes HTML special characters cleanly", () => {
    expect(escapeHtml(`<script>alert("x&y='1'")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&amp;y=&#39;1&#39;&quot;)&lt;/script&gt;",
    );
  });

  it("escapes orgName and senderEmail and sanitizes accent hex in Split-Key handoff email", () => {
    const msg = renderSplitKeyHandoffEmail({
      to: "client@example.com",
      handoffUrl: "https://gateward.dev/d/11111111-2222-4333-8444-555555555555#KeyABase64UrlValue",
      senderEmail: `alice+"><img src=x>@example.com`,
      orgName: `<script>alert(1)</script> Advisory`,
      brandAccentHex: "red;background:url(javascript:alert(1))",
      expiresAtIso: "2026-12-01T12:00:00.000Z",
      burnAfterView: true,
      pinRequired: true,
    });

    expect(msg.html).not.toContain("<script>");
    expect(msg.html).not.toContain("<img src=x>");
    expect(msg.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Advisory");
    expect(msg.html).toContain("#4F46E5");
    expect(msg.html).toContain(
      "https://gateward.dev/d/11111111-2222-4333-8444-555555555555#KeyABase64UrlValue",
    );
    expect(msg.text).toContain("Burn After Viewing is enabled");
  });

  it("renders zero decryption keys in Account-to-Account Contact Drop notification email", () => {
    const msg = renderContactDropNotificationEmail({
      to: "bob@example.com",
      inboxUrl: "https://gateward.dev/app/contacts",
      senderEmail: "alice@example.com",
      orgName: "Acme Security",
      brandAccentHex: "#0F766E",
      expiresAtIso: "2026-12-01T12:00:00.000Z",
      burnAfterView: false,
    });

    expect(msg.html).toContain("#0F766E");
    expect(msg.html).toContain("https://gateward.dev/app/contacts");
    expect(msg.html).not.toContain("#Key");
    expect(msg.html).toContain("No decryption keys were included");
  });

  it("renders the 6-digit OTP code cleanly in OTP verification email", () => {
    const msg = renderRevealOtpEmail({
      to: "client@example.com",
      otpCode: "482910",
      orgName: "Acme Security",
      brandAccentHex: "#0F766E",
    });

    expect(msg.subject).toContain("482910");
    expect(msg.html).toContain("482910");
    expect(msg.text).toContain("482910");
    expect(msg.html).toContain("10 minutes");
  });

  it("renders fragment-based reset and email-change links with HTML escaping", () => {
    const resetMsg = renderPasswordResetEmail({
      to: "user@example.com",
      resetUrl: "https://gateward.dev/reset-password#SecretResetToken123",
    });
    expect(resetMsg.html).toContain(
      "https://gateward.dev/reset-password#SecretResetToken123",
    );
    expect(resetMsg.html).toContain("30 minutes");
    expect(resetMsg.text).toContain("fresh identity keypair");

    const emailMsg = renderEmailChangeVerificationEmail({
      to: `alice+"><img src=x>@example.com`,
      verifyUrl: "https://gateward.dev/verify-email#EmailVerifyToken123",
    });
    expect(emailMsg.html).not.toContain("<img src=x>");
    expect(emailMsg.html).toContain(
      "https://gateward.dev/verify-email#EmailVerifyToken123",
    );
    expect(() =>
      renderPasswordResetEmail({
        to: "user@example.com",
        resetUrl: "javascript:alert(1)",
      }),
    ).toThrow();
  });
});
