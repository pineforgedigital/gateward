import {
  DEFAULT_BRAND_ACCENT_HEX,
  sanitizeBrandAccentHex,
} from "@/lib/settings/branding";
import type { EmailMessage } from "./mailer";

const DEFAULT_BRAND_ACCENT = DEFAULT_BRAND_ACCENT_HEX;

/**
 * Escapes HTML special characters for safe interpolation inside email templates.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function assertSafeHttpUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Email link must use http(s) protocol.");
  }
  return parsed.toString();
}

function formatExpiryUtc(expiresAtIso: string): string {
  const date = new Date(expiresAtIso);
  if (Number.isNaN(date.getTime())) {
    return expiresAtIso;
  }
  return `${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function wrapDarkEmailLayout(params: {
  orgName: string | null;
  brandAccentHex: string | null;
  eyebrow: string;
  heading: string;
  bodyHtml: string;
  footerNote: string;
}): string {
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;
  const displayOrg = params.orgName?.trim()
    ? escapeHtml(params.orgName.trim())
    : "Gateward";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#09090B;color:#F4F4F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#09090B;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#111114;border:1px solid #27272A;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="padding:20px 24px;border-bottom:1px solid #27272A;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="font-size:14px;font-weight:600;color:#F4F4F5;letter-spacing:0.04em;text-transform:uppercase;">
                    <span style="display:inline-block;width:10px;height:10px;border-radius:9999px;background-color:${safeAccent};margin-right:8px;vertical-align:middle;"></span>
                    ${displayOrg}
                  </td>
                  <td align="right" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#71717A;text-transform:uppercase;">
                    Zero-Knowledge Transfer
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px;">
              <p style="margin:0 0 8px 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:${safeAccent};">
                ${escapeHtml(params.eyebrow)}
              </p>
              <h1 style="margin:0 0 16px 0;font-size:20px;line-height:1.3;font-weight:600;color:#FAFAFA;">
                ${escapeHtml(params.heading)}
              </h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;border-top:1px solid #27272A;font-size:12px;line-height:1.5;color:#71717A;">
              <p style="margin:0 0 6px 0;">${escapeHtml(params.footerNote)}</p>
              <p style="margin:0;">Secured by Gateward &mdash; A Pineforge Digital product</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export interface ContactDropNotificationParams {
  to: string;
  inboxUrl: string;
  senderEmail: string;
  orgName: string | null;
  brandAccentHex: string | null;
  expiresAtIso: string;
  burnAfterView: boolean;
}

/**
 * Renders the zero-key notification email for an Account-to-Account X25519 Contact Drop.
 */
export function renderContactDropNotificationEmail(
  params: ContactDropNotificationParams,
): EmailMessage {
  const safeInboxUrl = assertSafeHttpUrl(params.inboxUrl);
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;
  const senderLabel = escapeHtml(params.senderEmail);
  const expiryLabel = formatExpiryUtc(params.expiresAtIso);
  const orgTitle = params.orgName?.trim()
    ? `${params.orgName.trim()} via Gateward`
    : "Gateward";

  const burnHtml = params.burnAfterView
    ? `<p style="margin:0 0 18px 0;padding:10px 12px;border:1px solid #F59E0B;background-color:#18181B;border-radius:6px;font-size:12px;color:#FDE68A;">Burn After Viewing is enabled: this payload self-destructs immediately after you decrypt it.</p>`
    : "";

  const html = wrapDarkEmailLayout({
    orgName: params.orgName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Direct X25519 Contact Drop",
    heading: "You received an encrypted contact drop",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        <strong style="color:#FAFAFA;">${senderLabel}</strong> sent an end-to-end encrypted drop directly to your Verified Contacts inbox. No decryption keys were included in this email.
      </p>
      ${burnHtml}
      <p style="margin:0 0 20px 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#A1A1AA;">
        Expires: ${escapeHtml(expiryLabel)}
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${safeAccent};">
            <a href="${escapeHtml(safeInboxUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#09090B;text-decoration:none;">
              Open Contacts Inbox
            </a>
          </td>
        </tr>
      </table>`,
    footerNote:
      "Sign in to your Gateward account and unlock your X25519 identity key locally in your browser to decrypt.",
  });

  const text = [
    `${orgTitle}: New Direct Contact Drop`,
    "",
    `${params.senderEmail} sent an encrypted drop to your Verified Contacts inbox.`,
    "No decryption keys are included in this notification.",
    params.burnAfterView
      ? "Burn After Viewing is enabled: it will self-destruct immediately after decryption."
      : "",
    `Expires: ${expiryLabel}`,
    `Open inbox: ${safeInboxUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    to: params.to,
    subject: `${orgTitle} — New encrypted drop from ${params.senderEmail}`,
    html,
    text,
  };
}

export interface SplitKeyHandoffEmailParams {
  to: string;
  handoffUrl: string;
  senderEmail: string;
  orgName: string | null;
  brandAccentHex: string | null;
  expiresAtIso: string;
  burnAfterView: boolean;
  pinRequired: boolean;
}

/**
 * Renders the Split-Key ("Two-Key Turn") handoff email containing `/d/[id]#<KeyA>`.
 * KeyB stays on the server and requires 6-digit email OTP verification on reveal.
 */
export function renderSplitKeyHandoffEmail(
  params: SplitKeyHandoffEmailParams,
): EmailMessage {
  const safeHandoffUrl = assertSafeHttpUrl(params.handoffUrl);
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;
  const senderLabel = escapeHtml(params.senderEmail);
  const expiryLabel = formatExpiryUtc(params.expiresAtIso);
  const orgTitle = params.orgName?.trim()
    ? `${params.orgName.trim()} via Gateward`
    : "Gateward";

  const warnings: string[] = [];
  if (params.burnAfterView) {
    warnings.push("Burn After Viewing is enabled (single reveal only).");
  }
  if (params.pinRequired) {
    warnings.push("The sender also attached an out-of-band 2FA PIN.");
  }

  const warningHtml =
    warnings.length > 0
      ? `<p style="margin:0 0 16px 0;padding:10px 12px;border:1px solid #F59E0B;background-color:#18181B;border-radius:6px;font-size:12px;color:#FDE68A;">${escapeHtml(warnings.join(" "))}</p>`
      : "";

  const html = wrapDarkEmailLayout({
    orgName: params.orgName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Split-Key Protected Handoff",
    heading: "You have a zero-knowledge encrypted transfer waiting",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        <strong style="color:#FAFAFA;">${senderLabel}</strong> shared an encrypted transfer with you. This link carries only half of the decryption key; you will verify your email with a 6-digit code before decryption unlocks.
      </p>
      ${warningHtml}
      <p style="margin:0 0 20px 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#A1A1AA;">
        Expires: ${escapeHtml(expiryLabel)}
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:18px;">
        <tr>
          <td style="border-radius:6px;background-color:${safeAccent};">
            <a href="${escapeHtml(safeHandoffUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#09090B;text-decoration:none;">
              Verify Email &amp; Decrypt
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.5;color:#71717A;word-break:break-all;">
        Direct link: ${escapeHtml(safeHandoffUrl)}
      </p>`,
    footerNote:
      "Neither this email nor Gateward servers alone contain the complete key to decrypt this payload.",
  });

  const text = [
    `${orgTitle}: Encrypted Transfer from ${params.senderEmail}`,
    "",
    "Open the link below and confirm your email address with a 6-digit verification code to unlock decryption:",
    safeHandoffUrl,
    "",
    ...warnings,
    `Expires: ${expiryLabel}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    to: params.to,
    subject: `${orgTitle} — Encrypted handoff from ${params.senderEmail}`,
    html,
    text,
  };
}

export interface RevealOtpEmailParams {
  to: string;
  otpCode: string;
  orgName: string | null;
  brandAccentHex: string | null;
}

/**
 * Renders the 6-digit email verification OTP email (10-minute TTL).
 */
export function renderRevealOtpEmail(
  params: RevealOtpEmailParams,
): EmailMessage {
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;
  const safeOtp = escapeHtml(params.otpCode);
  const orgTitle = params.orgName?.trim()
    ? `${params.orgName.trim()} via Gateward`
    : "Gateward";

  const html = wrapDarkEmailLayout({
    orgName: params.orgName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Email Verification Code",
    heading: "Confirm your email to unlock decryption",
    bodyHtml: `
      <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        Enter the 6-digit verification code below on the Gateward reveal page to release the server key share and decrypt your payload locally.
      </p>
      <div style="margin:0 0 18px 0;padding:16px;border:1px solid #27272A;background-color:#09090B;border-radius:6px;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:0.28em;color:${safeAccent};">
          ${safeOtp}
        </span>
      </div>
      <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#A1A1AA;">
        This code expires in 10 minutes and becomes invalid after 5 failed attempts.
      </p>`,
    footerNote:
      "If you did not request this verification code, you may ignore this email.",
  });

  const text = [
    `${orgTitle}: Verification Code`,
    "",
    `Your 6-digit Gateward verification code is: ${params.otpCode}`,
    "This code expires in 10 minutes.",
  ].join("\n");

  return {
    to: params.to,
    subject: `${params.otpCode} — Your ${orgTitle} verification code`,
    html,
    text,
  };
}

export interface OrgInviteEmailParams {
  to: string;
  organizationName: string;
  inviterEmail: string;
  role: string;
  teamUrl: string;
  brandAccentHex: string | null;
}

/**
 * Renders the zero-secret organization membership invitation notification email.
 */
export function renderOrgInviteEmail(
  params: OrgInviteEmailParams,
): EmailMessage {
  const safeTeamUrl = assertSafeHttpUrl(params.teamUrl);
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;
  const safeOrg = escapeHtml(params.organizationName);
  const safeInviter = escapeHtml(params.inviterEmail);
  const safeRole = escapeHtml(params.role);

  const html = wrapDarkEmailLayout({
    orgName: params.organizationName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Team Organization Invitation",
    heading: `Join ${safeOrg} on Gateward`,
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        <strong style="color:#FAFAFA;">${safeInviter}</strong> invited you to join <strong style="color:#FAFAFA;">${safeOrg}</strong> as a team <strong style="color:#FAFAFA;">${safeRole}</strong>. No encryption keys were shared in this message.
      </p>
      <p style="margin:0 0 20px 0;font-size:13px;line-height:1.5;color:#A1A1AA;">
        Once accepted, external uploaders to your organization&apos;s Team Dropboxes will encrypt files directly to your X25519 identity key.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${safeAccent};">
            <a href="${escapeHtml(safeTeamUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#09090B;text-decoration:none;">
              Review Invitation
            </a>
          </td>
        </tr>
      </table>`,
    footerNote:
      "Sign in to your Gateward account to accept or decline this organization invitation.",
  });

  const text = [
    `${params.organizationName} via Gateward: Team Invitation`,
    "",
    `${params.inviterEmail} invited you to join ${params.organizationName} as ${params.role}.`,
    "No encryption keys or secrets are included in this email.",
    `Review invitation: ${safeTeamUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Invitation to join ${params.organizationName} on Gateward`,
    html,
    text,
  };
}
