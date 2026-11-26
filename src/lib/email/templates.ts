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

export interface PasswordResetEmailParams {
  to: string;
  resetUrl: string;
}

/**
 * Renders the single-use 30-minute Password Reset + Fresh Key Rotation email.
 * The token stays inside the URL `#fragment` so servers/referrers never log it.
 */
export function renderPasswordResetEmail(
  params: PasswordResetEmailParams,
): EmailMessage {
  const safeResetUrl = assertSafeHttpUrl(params.resetUrl);

  const html = wrapDarkEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Password Reset",
    heading: "Reset your Gateward password with fresh encryption keys",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        We received a request to reset your Gateward password. Because Gateward cannot read or recover your existing encryption keys without your password, Passkey, or Recovery Key, completing this reset generates a fresh identity keypair.
      </p>
      <p style="margin:0 0 18px 0;padding:10px 12px;border:1px solid #F59E0B;background-color:#18181B;border-radius:6px;font-size:12px;line-height:1.5;color:#FDE68A;">
        Your account, teams, billing plan, and Dropbox links remain intact. Unread inbox items encrypted to your previous key will no longer be decryptable.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:18px;">
        <tr>
          <td style="border-radius:6px;background-color:${DEFAULT_BRAND_ACCENT};">
            <a href="${escapeHtml(safeResetUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Reset Password &amp; Rotate Keys
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.5;color:#A1A1AA;">
        This single-use link expires in 30 minutes.
      </p>`,
    footerNote:
      "If you did not request a password reset, you can safely ignore this email. Your existing keys have not changed.",
  });

  const text = [
    "Gateward: Reset your password with fresh encryption keys",
    "",
    "Open the single-use link below within 30 minutes to set a new password and generate a fresh identity keypair:",
    safeResetUrl,
    "",
    "What stays intact: your account, teams, billing plan, and Dropbox links.",
    "What changes: unread items encrypted to your previous identity key cannot be decrypted.",
    "",
    "If you did not request this reset, ignore this email.",
  ].join("\n");

  return {
    to: params.to,
    subject: "Reset your Gateward password (30-minute link)",
    html,
    text,
  };
}

export interface EmailChangeVerificationEmailParams {
  to: string;
  verifyUrl: string;
}

/**
 * Renders the single-use 30-minute Email Address Change confirmation email.
 */
export function renderEmailChangeVerificationEmail(
  params: EmailChangeVerificationEmailParams,
): EmailMessage {
  const safeVerifyUrl = assertSafeHttpUrl(params.verifyUrl);

  const html = wrapDarkEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Email Address Verification",
    heading: "Confirm your new Gateward email address",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        Click below to confirm changing your Gateward sign-in email address to <strong style="color:#FAFAFA;">${escapeHtml(params.to)}</strong>.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:18px;">
        <tr>
          <td style="border-radius:6px;background-color:${DEFAULT_BRAND_ACCENT};">
            <a href="${escapeHtml(safeVerifyUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Confirm Email Address
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.5;color:#A1A1AA;">
        This single-use verification link expires in 30 minutes. Your encryption keys remain unchanged.
      </p>`,
    footerNote:
      "If you did not request an email address change on Gateward, you may ignore this message.",
  });

  const text = [
    "Gateward: Confirm your new email address",
    "",
    `Confirm changing your Gateward email address to ${params.to} by opening this single-use link within 30 minutes:`,
    safeVerifyUrl,
    "",
    "Your encryption keys remain unchanged.",
  ].join("\n");

  return {
    to: params.to,
    subject: "Confirm your new Gateward email address",
    html,
    text,
  };
}

export interface TransferViewedNotificationParams {
  to: string;
  dashboardUrl: string;
  transferId: string;
  burnAfterView: boolean;
}

/**
 * Renders a zero-knowledge activity email when a transfer is revealed by a recipient.
 */
export function renderTransferViewedNotificationEmail(
  params: TransferViewedNotificationParams,
): EmailMessage {
  const safeDashboardUrl = assertSafeHttpUrl(params.dashboardUrl);
  const shortId = escapeHtml(params.transferId.slice(0, 8));

  const html = wrapDarkEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Transfer Activity",
    heading: "Your encrypted transfer was viewed",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        Transfer <strong style="color:#FAFAFA;">#${shortId}</strong> was just revealed by a recipient.${params.burnAfterView ? " Burn After Viewing was enabled, so the payload is now marked for destruction." : ""}
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${DEFAULT_BRAND_ACCENT};">
            <a href="${escapeHtml(safeDashboardUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Open Workspace
            </a>
          </td>
        </tr>
      </table>`,
    footerNote:
      "Manage email alerts anytime in Settings -> Account & Preferences.",
  });

  const text = [
    "Gateward: Your encrypted transfer was viewed",
    "",
    `Transfer #${params.transferId.slice(0, 8)} was revealed.${params.burnAfterView ? " Burn After Viewing was enabled." : ""}`,
    `Open workspace: ${safeDashboardUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward — Transfer #${params.transferId.slice(0, 8)} was viewed`,
    html,
    text,
  };
}

export interface DropboxSubmissionNotificationParams {
  to: string;
  dropboxesUrl: string;
  dropboxTitle: string;
}

/**
 * Renders a zero-knowledge activity email when a new encrypted Dropbox submission arrives.
 */
export function renderDropboxSubmissionNotificationEmail(
  params: DropboxSubmissionNotificationParams,
): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.dropboxesUrl);
  const safeTitle = escapeHtml(params.dropboxTitle);

  const html = wrapDarkEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Dropbox Submission",
    heading: "New encrypted submission received",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        Someone uploaded an encrypted submission to <strong style="color:#FAFAFA;">${safeTitle}</strong>. Unlock your vault locally in your browser to inspect and decrypt it.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${DEFAULT_BRAND_ACCENT};">
            <a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Open Dropboxes
            </a>
          </td>
        </tr>
      </table>`,
    footerNote:
      "Manage email alerts anytime in Settings -> Account & Preferences.",
  });

  const text = [
    "Gateward: New encrypted Dropbox submission",
    "",
    `A new encrypted submission arrived in "${params.dropboxTitle}".`,
    `Open Dropboxes: ${safeUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward — New submission in ${params.dropboxTitle}`,
    html,
    text,
  };
}

export interface RoomItemNotificationParams {
  to: string;
  roomsUrl: string;
  itemKind: "note" | "file";
}

/**
 * Renders a zero-knowledge activity email when a participant posts in an Exchange Room.
 */
export function renderRoomItemNotificationEmail(
  params: RoomItemNotificationParams,
): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.roomsUrl);
  const itemLabel = params.itemKind === "file" ? "an encrypted file" : "an encrypted note";

  const html = wrapDarkEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Exchange Room Activity",
    heading: "New item in your Exchange Room",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        A participant added ${escapeHtml(itemLabel)} to one of your active Exchange Rooms. Open your workspace to decrypt and review it.
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${DEFAULT_BRAND_ACCENT};">
            <a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Open Exchange Rooms
            </a>
          </td>
        </tr>
      </table>`,
    footerNote:
      "Manage email alerts anytime in Settings -> Account & Preferences.",
  });

  const text = [
    "Gateward: New item in your Exchange Room",
    "",
    `A participant added ${itemLabel} to your Exchange Room.`,
    `Open Exchange Rooms: ${safeUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: "Gateward — New item added to your Exchange Room",
    html,
    text,
  };
}

/**
 * Sends a zero-knowledge expiry reminder for an unviewed transfer or empty dropbox.
 * Never includes filenames, secret contents, or `#fragment` decryption keys.
 */
export function renderExpiryReminderEmail(params: {
  to: string;
  targetKind: "transfer" | "dropbox";
  targetUrl: string;
  expiresAtIso: string;
  orgName?: string | null;
  brandAccentHex?: string | null;
}): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.targetUrl);
  const expiryText = formatExpiryUtc(params.expiresAtIso);
  const isTransfer = params.targetKind === "transfer";
  const subject = isTransfer
    ? "Gateward — Reminder: Unviewed encrypted transfer expiring soon"
    : "Gateward — Reminder: Client dropbox request expiring soon";
  const heading = isTransfer
    ? "Encrypted transfer awaiting pickup"
    : "Client dropbox awaiting upload";
  const intro = isTransfer
    ? "An encrypted transfer sent to you has not been opened yet and is approaching automatic deletion."
    : "An encrypted client upload request linked to this email has not received a submission yet and is approaching automatic closure.";
  const ctaLabel = isTransfer ? "Open Transfer Landing Page" : "Open Upload Dropbox";
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;

  const html = wrapDarkEmailLayout({
    orgName: params.orgName ?? null,
    brandAccentHex: params.brandAccentHex ?? null,
    eyebrow: "Automated Expiry Reminder",
    heading,
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        ${escapeHtml(intro)}
      </p>
      <p style="margin:0 0 18px 0;font-size:13px;color:#A1A1AA;">
        Scheduled expiration: <strong style="color:#FFFFFF;">${escapeHtml(expiryText)}</strong>
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${safeAccent};">
            <a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              ${escapeHtml(ctaLabel)}
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:18px 0 0 0;font-size:12px;line-height:1.5;color:#A1A1AA;">
        Zero-knowledge notice: Gateward cannot see filenames, contents, or your browser decryption key (#fragment), so this reminder intentionally contains no payload details.
      </p>`,
    footerNote:
      "This reminder email address has been permanently scrubbed from Gateward storage.",
  });

  const text = [
    `Gateward: ${heading}`,
    "",
    intro,
    `Scheduled expiration: ${expiryText}`,
    `${ctaLabel}: ${safeUrl}`,
    "",
    "Zero-knowledge notice: Your decryption key (#fragment) is never stored by Gateward.",
  ].join("\n");

  return {
    to: params.to,
    subject,
    html,
    text,
  };
}

/**
 * Renders an email inviting a client to submit encrypted files into an active Gateward Dropbox.
 * Never embeds keys or sensitive file contents.
 */
export function renderDropboxInviteEmail(params: {
  to: string;
  dropboxUrl: string;
  dropboxTitle: string;
  senderEmail: string;
  orgName?: string | null;
  brandAccentHex?: string | null;
  expiresAtIso: string;
  customNote?: string | null;
}): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.dropboxUrl);
  const expiryText = formatExpiryUtc(params.expiresAtIso);
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex) ?? DEFAULT_BRAND_ACCENT;
  const senderDisplay = escapeHtml(params.senderEmail);
  const titleDisplay = escapeHtml(params.dropboxTitle);
  const noteBlock = params.customNote?.trim()
    ? `<p style="margin:0 0 16px 0;padding:12px;border-left:3px solid ${safeAccent};background-color:#18181B;font-size:13px;line-height:1.5;color:#E4E4E7;">${escapeHtml(params.customNote.trim())}</p>`
    : "";

  const html = wrapDarkEmailLayout({
    orgName: params.orgName ?? null,
    brandAccentHex: params.brandAccentHex ?? null,
    eyebrow: "Encrypted Upload Request",
    heading: `Requested files: ${titleDisplay}`,
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#D4D4D8;">
        <strong style="color:#FAFAFA;">${senderDisplay}</strong> requested documents via an end-to-end encrypted Gateward dropbox. No account registration is required.
      </p>
      ${noteBlock}
      <p style="margin:0 0 18px 0;font-size:13px;color:#A1A1AA;">
        Upload window expires: <strong style="color:#FFFFFF;">${escapeHtml(expiryText)}</strong>
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:6px;background-color:${safeAccent};">
            <a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:12px 20px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;">
              Open Encrypted Upload Link
            </a>
          </td>
        </tr>
      </table>`,
    footerNote:
      "Every file you select is encrypted inside your browser before transmission.",
  });

  const textLines = [
    `Gateward: Encrypted upload request (${params.dropboxTitle})`,
    "",
    `${params.senderEmail} invited you to upload files via Gateward without creating an account.`,
    ...(params.customNote?.trim() ? ["", params.customNote.trim()] : []),
    "",
    `Expires: ${expiryText}`,
    `Open upload link: ${safeUrl}`,
  ];

  return {
    to: params.to,
    subject: `Gateward — Secure file upload request: ${params.dropboxTitle}`,
    html,
    text: textLines.join("\n"),
  };
}
