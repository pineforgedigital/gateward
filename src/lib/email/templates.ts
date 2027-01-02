import {
  DEFAULT_BRAND_ACCENT_HEX,
  sanitizeBrandAccentHex,
} from "@/lib/settings/branding";
import type { PlanTier } from "@/lib/entitlements/plans";
import { sanitizeEmailSubject, type EmailMessage } from "./mailer";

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

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928
    ? srgb / 12.92
    : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG relative luminance on a `#RRGGBB` accent color and returns a high-contrast
 * button label color (`#FFFFFF` on rich/dark accents, `#0A2540` on bright accents).
 */
export function pickAccessibleButtonTextColor(
  hexColor: string,
): "#FFFFFF" | "#0A2540" {
  const clean = sanitizeBrandAccentHex(hexColor) ?? DEFAULT_BRAND_ACCENT;
  const r = linearizeChannel(Number.parseInt(clean.slice(1, 3), 16));
  const g = linearizeChannel(Number.parseInt(clean.slice(3, 5), 16));
  const b = linearizeChannel(Number.parseInt(clean.slice(5, 7), 16));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const contrastWhite = 1.05 / (luminance + 0.05);
  const contrastInk = (luminance + 0.05) / (0.019 + 0.05);
  return contrastInk >= contrastWhite ? "#0A2540" : "#FFFFFF";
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

function wrapLightEmailLayout(params: {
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
<body style="margin:0;padding:0;background-color:#F8FAFC;color:#0A2540;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;border-bottom:1px solid #E2E8F0;background-color:#FFFFFF;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="font-size:15px;font-weight:600;color:#0A2540;">
                    <span style="display:inline-block;width:10px;height:10px;border-radius:9999px;background-color:${safeAccent};margin-right:8px;vertical-align:middle;"></span>
                    ${displayOrg}
                  </td>
                  <td align="right" style="font-size:12px;font-weight:500;color:#64748B;">
                    Protected end-to-end
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px;background-color:#FFFFFF;">
              <p style="margin:0 0 8px 0;font-size:12px;font-weight:600;color:${safeAccent};">
                ${escapeHtml(params.eyebrow)}
              </p>
              <h1 style="margin:0 0 14px 0;font-size:21px;line-height:1.3;font-weight:600;color:#0A2540;">
                ${escapeHtml(params.heading)}
              </h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;border-top:1px solid #E2E8F0;background-color:#F8FAFC;font-size:12px;line-height:1.5;color:#64748B;">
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

function renderPrimaryCtaButton(params: {
  href: string;
  label: string;
  accentHex: string;
  marginBottomPx?: number;
}): string {
  const safeAccent = sanitizeBrandAccentHex(params.accentHex) ?? DEFAULT_BRAND_ACCENT;
  const textColor = pickAccessibleButtonTextColor(safeAccent);
  const mb = params.marginBottomPx ?? 0;

  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0"${mb > 0 ? ` style="margin-bottom:${mb}px;"` : ""}>
  <tr>
    <td style="border-radius:8px;background-color:${safeAccent};">
      <a href="${escapeHtml(params.href)}" style="display:inline-block;padding:12px 20px;font-size:14px;font-weight:600;color:${textColor};text-decoration:none;">
        ${escapeHtml(params.label)}
      </a>
    </td>
  </tr>
</table>`;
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
 * Renders the zero-key notification email for a Verified Contacts encrypted delivery.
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
    ? `<p style="margin:0 0 16px 0;padding:10px 12px;border:1px solid #FDE68A;background-color:#FFFBEB;border-radius:8px;font-size:13px;line-height:1.5;color:#92400E;">This delivery deletes automatically right after you open it.</p>`
    : "";

  const html = wrapLightEmailLayout({
    orgName: params.orgName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Private contact delivery",
    heading: "You received a private encrypted delivery",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        <strong style="color:#0A2540;">${senderLabel}</strong> sent private files or a message directly to your Gateward inbox. No decryption keys were included in this email.
      </p>
      ${burnHtml}
      <p style="margin:0 0 18px 0;font-size:13px;color:#64748B;">
        Expires: <strong style="color:#0A2540;">${escapeHtml(expiryLabel)}</strong>
      </p>
      ${renderPrimaryCtaButton({
      href: safeInboxUrl,
      label: "Open inbox",
      accentHex: safeAccent,
    })}`,
    footerNote:
      "Sign in and unlock your workspace keys in your browser to view this delivery.",
  });

  const text = [
    `${orgTitle}: New private delivery`,
    "",
    `${params.senderEmail} sent private files or a message to your Gateward inbox.`,
    "No decryption keys are included in this email.",
    params.burnAfterView
      ? "Delete after viewing is enabled: this delivery deletes immediately after you view it."
      : "",
    `Expires: ${expiryLabel}`,
    `Open inbox: ${safeInboxUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    to: params.to,
    subject: `${orgTitle}: New encrypted drop from ${params.senderEmail}`,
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
 * Renders the email delivery notification with 6-digit email verification code protection.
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
    warnings.push("Deletes immediately after viewing (single view only).");
  }
  if (params.pinRequired) {
    warnings.push("The sender also requires an access PIN.");
  }

  const warningHtml =
    warnings.length > 0
      ? `<p style="margin:0 0 16px 0;padding:10px 12px;border:1px solid #FDE68A;background-color:#FFFBEB;border-radius:8px;font-size:13px;line-height:1.5;color:#92400E;">${escapeHtml(warnings.join(" "))}</p>`
      : "";

  const html = wrapLightEmailLayout({
    orgName: params.orgName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Private delivery",
    heading: "You have a private message or files waiting",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        <strong style="color:#0A2540;">${senderLabel}</strong> shared something privately with you. Open the link below and confirm your email address with a 6-digit code to view it.
      </p>
      ${warningHtml}
      <p style="margin:0 0 18px 0;font-size:13px;color:#64748B;">
        Expires: <strong style="color:#0A2540;">${escapeHtml(expiryLabel)}</strong>
      </p>
      ${renderPrimaryCtaButton({
      href: safeHandoffUrl,
      label: "Verify email and open",
      accentHex: safeAccent,
      marginBottomPx: 18,
    })}
      <p style="margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.5;color:#64748B;word-break:break-all;">
        Direct link: ${escapeHtml(safeHandoffUrl)}
      </p>`,
    footerNote:
      "Everything opens strictly inside your browser. No account is required.",
  });

  const text = [
    `${orgTitle}: Encrypted transfer from ${params.senderEmail}`,
    "",
    "Open the link below and confirm your email address with a 6-digit verification code to open:",
    safeHandoffUrl,
    "",
    ...warnings,
    `Expires: ${expiryLabel}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    to: params.to,
    subject: `${orgTitle}: Encrypted transfer from ${params.senderEmail}`,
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
 * Renders the 6-digit email verification code email (10-minute TTL).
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

  const html = wrapLightEmailLayout({
    orgName: params.orgName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Verification code",
    heading: "Enter this code to open your delivery",
    bodyHtml: `
      <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#475569;">
        Enter the 6-digit code below on the Gateward page to confirm your email address and unlock your files.
      </p>
      <div style="margin:0 0 18px 0;padding:16px;border:1px solid #E2E8F0;background-color:#F8FAFC;border-radius:10px;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:0.28em;font-variant-numeric:tabular-nums;color:${safeAccent};">
          ${safeOtp}
        </span>
      </div>
      <p style="margin:0;font-size:13px;color:#64748B;">
        This code expires in 10 minutes and locks after 5 incorrect attempts.
      </p>`,
    footerNote:
      "If you did not request this code, you can safely ignore this email.",
  });

  const text = [
    `${orgTitle}: Verification code`,
    "",
    `Your 6-digit Gateward verification code is: ${params.otpCode}`,
    "This code expires in 10 minutes.",
  ].join("\n");

  return {
    to: params.to,
    subject: `${params.otpCode}: Your ${orgTitle} verification code`,
    html,
    text,
  };
}

export interface SignupOtpEmailParams {
  to: string;
  firstName: string;
  otpCode: string;
}

/**
 * Renders the 6-digit account signup email verification code (10-minute TTL, 5-attempt cap).
 */
export function renderSignupOtpEmail(
  params: SignupOtpEmailParams,
): EmailMessage {
  const safeOtp = escapeHtml(params.otpCode);
  const greeting = params.firstName.trim()
    ? `Hi ${escapeHtml(params.firstName.trim())},`
    : "Hi,";

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Verify your email",
    heading: "Confirm your email to create your account",
    bodyHtml: `
      <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        ${greeting}
      </p>
      <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#475569;">
        Enter the 6-digit verification code below on Gateward to confirm your email address before setting up your encryption keys.
      </p>
      <div style="margin:0 0 18px 0;padding:16px;border:1px solid #E2E8F0;background-color:#F8FAFC;border-radius:10px;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:0.28em;font-variant-numeric:tabular-nums;color:${DEFAULT_BRAND_ACCENT};">
          ${safeOtp}
        </span>
      </div>
      <p style="margin:0;font-size:13px;color:#64748B;">
        This code expires in 10 minutes and locks after 5 incorrect attempts.
      </p>`,
    footerNote:
      "If you did not start creating a Gateward account, you can safely ignore this email.",
  });

  const text = [
    "Gateward: Verify your email",
    "",
    params.firstName.trim() ? `Hi ${params.firstName.trim()},` : "Hi,",
    "",
    `Your 6-digit Gateward signup verification code is: ${params.otpCode}`,
    "This code expires in 10 minutes and locks after 5 incorrect attempts.",
    "",
    "If you did not start creating a Gateward account, you can safely ignore this email.",
  ].join("\n");

  return {
    to: params.to,
    subject: `${params.otpCode}: Verify your Gateward email`,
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
  isNewUserInvite?: boolean;
}

/**
 * Renders the organization membership invitation email.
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
  const isNewUser = Boolean(params.isNewUserInvite);
  const ctaLabel = isNewUser ? "Create account & join team" : "Review invitation";
  const detailCopy = isNewUser
    ? `Create a free Gateward account using this email address to generate your browser encryption keys and join ${safeOrg} automatically.`
    : "Once you accept, you can receive and open encrypted files sent to your team workspace.";
  const footerNote = isNewUser
    ? "This invitation link expires in 14 days."
    : "Sign in to your Gateward account to accept or decline this invitation.";

  const html = wrapLightEmailLayout({
    orgName: params.organizationName,
    brandAccentHex: params.brandAccentHex,
    eyebrow: "Team invitation",
    heading: `Join ${safeOrg} on Gateward`,
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#475569;">
        <strong style="color:#0A2540;">${safeInviter}</strong> invited you to join <strong style="color:#0A2540;">${safeOrg}</strong> as <strong style="color:#0A2540;">${safeRole}</strong>.
      </p>
      <p style="margin:0 0 20px 0;font-size:13px;line-height:1.5;color:#64748B;">
        ${detailCopy}
      </p>
      ${renderPrimaryCtaButton({
      href: safeTeamUrl,
      label: ctaLabel,
      accentHex: safeAccent,
    })}`,
    footerNote,
  });

  const text = [
    `${params.organizationName} via Gateward: Team invitation`,
    "",
    `${params.inviterEmail} invited you to join ${params.organizationName} as ${params.role}.`,
    "No encryption keys or secrets are included in this email.",
    `${ctaLabel}: ${safeTeamUrl}`,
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
 */
export function renderPasswordResetEmail(
  params: PasswordResetEmailParams,
): EmailMessage {
  const safeResetUrl = assertSafeHttpUrl(params.resetUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Password reset",
    heading: "Reset your Gateward password with fresh encryption keys",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#475569;">
        We received a request to reset your Gateward password. Because Gateward cannot read your saved encryption keys without your password, Passkey, or Recovery Key, completing this reset creates a fresh identity keypair.
      </p>
      <p style="margin:0 0 18px 0;padding:10px 12px;border:1px solid #FDE68A;background-color:#FFFBEB;border-radius:8px;font-size:13px;line-height:1.5;color:#92400E;">
        Your account, teams, billing plan, and upload links stay intact. Older unopened inbox deliveries encrypted to your previous key can no longer be opened.
      </p>
      ${renderPrimaryCtaButton({
      href: safeResetUrl,
      label: "Reset password",
      accentHex: DEFAULT_BRAND_ACCENT,
      marginBottomPx: 18,
    })}
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">
        This single-use link expires in 30 minutes.
      </p>`,
    footerNote:
      "If you did not request a password reset, you can safely ignore this email. Nothing has changed.",
  });

  const text = [
    "Gateward: Reset your password with fresh encryption keys",
    "",
    "Open the single-use link below within 30 minutes to set a new password and generate a fresh identity keypair:",
    safeResetUrl,
    "",
    "What stays intact: your account, teams, billing plan, and upload links.",
    "What changes: unread items encrypted to your previous key cannot be decrypted.",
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

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Email verification",
    heading: "Confirm your new Gateward email address",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        Click below to confirm changing your Gateward sign-in email address to <strong style="color:#0A2540;">${escapeHtml(params.to)}</strong>.
      </p>
      ${renderPrimaryCtaButton({
      href: safeVerifyUrl,
      label: "Confirm email address",
      accentHex: DEFAULT_BRAND_ACCENT,
      marginBottomPx: 18,
    })}
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">
        This single-use link expires in 30 minutes. Your saved workspace keys stay unchanged.
      </p>`,
    footerNote:
      "If you did not request an email address change on Gateward, you can ignore this message.",
  });

  const text = [
    "Gateward: Confirm your new email address",
    "",
    `Confirm changing your Gateward email address to ${params.to} by opening this single-use link within 30 minutes:`,
    safeVerifyUrl,
    "",
    "Your saved workspace keys stay unchanged.",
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
 * Renders an activity email when a transfer is opened by a recipient.
 */
export function renderTransferViewedNotificationEmail(
  params: TransferViewedNotificationParams,
): EmailMessage {
  const safeDashboardUrl = assertSafeHttpUrl(params.dashboardUrl);
  const shortId = escapeHtml(params.transferId.slice(0, 8));

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Activity update",
    heading: "Your delivery was opened",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        Transfer <strong style="color:#0A2540;">#${shortId}</strong> was just opened by a recipient.${params.burnAfterView ? " Auto-delete after viewing was enabled, so it is now scheduled for permanent removal." : ""}
      </p>
      ${renderPrimaryCtaButton({
      href: safeDashboardUrl,
      label: "Open workspace",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote:
      "Manage email alerts anytime in Settings.",
  });

  const text = [
    "Gateward: Your delivery was opened",
    "",
    `Transfer #${params.transferId.slice(0, 8)} was opened.${params.burnAfterView ? " Auto-delete after viewing was enabled." : ""}`,
    `Open workspace: ${safeDashboardUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward: Transfer #${params.transferId.slice(0, 8)} was viewed`,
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
 * Renders an activity email when a new encrypted Dropbox submission arrives.
 */
export function renderDropboxSubmissionNotificationEmail(
  params: DropboxSubmissionNotificationParams,
): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.dropboxesUrl);
  const safeTitle = escapeHtml(params.dropboxTitle);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Upload received",
    heading: "New private upload received",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        Someone submitted encrypted files to <strong style="color:#0A2540;">${safeTitle}</strong>. Open your workspace to review and download them.
      </p>
      ${renderPrimaryCtaButton({
      href: safeUrl,
      label: "Open File Requests",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote:
      "Manage email alerts anytime in Settings.",
  });

  const text = [
    "Gateward: New private upload received",
    "",
    `A new encrypted upload arrived in "${params.dropboxTitle}".`,
    `Open File Requests: ${safeUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward: New submission in ${params.dropboxTitle}`,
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
 * Renders an activity email when a participant posts in an Exchange Room.
 */
export function renderRoomItemNotificationEmail(
  params: RoomItemNotificationParams,
): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.roomsUrl);
  const itemLabel = params.itemKind === "file" ? "a new file" : "a new note";

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Client room update",
    heading: "New item in your client room",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        A participant added ${escapeHtml(itemLabel)} to one of your active client rooms. Open your workspace to view it.
      </p>
      ${renderPrimaryCtaButton({
      href: safeUrl,
      label: "Open client rooms",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote:
      "Manage email alerts anytime in Settings.",
  });

  const text = [
    "Gateward: New item in your client room",
    "",
    `A participant added ${itemLabel} to your client room.`,
    `Open client rooms: ${safeUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: "Gateward: New item added to your Client Room",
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
  checklistProgress?: {
    remainingRequired: number;
    totalRequired: number;
    checkpointHours?: number;
    hasMoreReminders?: boolean;
  } | null;
}): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.targetUrl);
  const expiryText = formatExpiryUtc(params.expiresAtIso);
  const isTransfer = params.targetKind === "transfer";
  const checklistProgress =
    !isTransfer &&
      params.checklistProgress &&
      params.checklistProgress.totalRequired > 0
      ? params.checklistProgress
      : null;

  const subject = isTransfer
    ? "Gateward: Reminder - Unviewed private transfer expiring soon"
    : checklistProgress
      ? `Gateward: Reminder - ${checklistProgress.remainingRequired} of ${checklistProgress.totalRequired} requested items remaining`
      : "Gateward: Reminder - File upload link expiring soon";
  const heading = isTransfer
    ? "Private delivery waiting to be opened"
    : checklistProgress
      ? `${checklistProgress.remainingRequired} of ${checklistProgress.totalRequired} requested items remaining`
      : "File upload request waiting";
  const intro = isTransfer
    ? "A private transfer sent to you has not been opened yet and is scheduled for automatic deletion."
    : checklistProgress
      ? `Your private upload checklist still has ${checklistProgress.remainingRequired} of ${checklistProgress.totalRequired} required ${checklistProgress.totalRequired === 1 ? "item" : "items"} remaining before the upload link closes.`
      : "A private file upload request linked to this email has not received a submission yet and is approaching its deadline.";
  const ctaLabel = isTransfer
    ? "Open delivery page"
    : checklistProgress
      ? "Upload remaining documents"
      : "Open upload page";
  const safeAccent =
    sanitizeBrandAccentHex(params.brandAccentHex ?? null) ?? DEFAULT_BRAND_ACCENT;

  const footerNote = checklistProgress?.hasMoreReminders
    ? "Reminders stop automatically as soon as all required items are uploaded."
    : "Your reminder email address has been cleared from Gateward after sending this notice.";

  const html = wrapLightEmailLayout({
    orgName: params.orgName ?? null,
    brandAccentHex: params.brandAccentHex ?? null,
    eyebrow: checklistProgress ? "Document checklist reminder" : "Expiration reminder",
    heading,
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        ${escapeHtml(intro)}
      </p>
      <p style="margin:0 0 18px 0;font-size:13px;color:#64748B;">
        Scheduled deletion: <strong style="color:#0A2540;">${escapeHtml(expiryText)}</strong>
      </p>
      ${renderPrimaryCtaButton({
      href: safeUrl,
      label: ctaLabel,
      accentHex: safeAccent,
    })}
      <p style="margin:18px 0 0 0;font-size:12px;line-height:1.5;color:#64748B;">
        Privacy notice: Gateward cannot see filenames, contents, or your browser link key, so this reminder intentionally contains no details.
      </p>`,
    footerNote,
  });

  const text = [
    `Gateward: ${heading}`,
    "",
    intro,
    `Scheduled deletion: ${expiryText}`,
    `${ctaLabel}: ${safeUrl}`,
    "",
    "Privacy notice: Gateward never stores file details or your decryption key.",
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
    sanitizeBrandAccentHex(params.brandAccentHex ?? null) ?? DEFAULT_BRAND_ACCENT;
  const senderDisplay = escapeHtml(params.senderEmail);
  const titleDisplay = escapeHtml(params.dropboxTitle);
  const noteBlock = params.customNote?.trim()
    ? `<p style="margin:0 0 16px 0;padding:12px;border-left:3px solid ${safeAccent};background-color:#F8FAFC;border-radius:0 6px 6px 0;font-size:13px;line-height:1.5;color:#334155;">${escapeHtml(params.customNote.trim())}</p>`
    : "";

  const html = wrapLightEmailLayout({
    orgName: params.orgName ?? null,
    brandAccentHex: params.brandAccentHex ?? null,
    eyebrow: "Private upload request",
    heading: `Requested files: ${titleDisplay}`,
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        <strong style="color:#0A2540;">${senderDisplay}</strong> asked you to upload files through a private Gateward link. No account signup is required.
      </p>
      ${noteBlock}
      <p style="margin:0 0 18px 0;font-size:13px;color:#64748B;">
        Upload deadline: <strong style="color:#0A2540;">${escapeHtml(expiryText)}</strong>
      </p>
      ${renderPrimaryCtaButton({
      href: safeUrl,
      label: "Open upload link",
      accentHex: safeAccent,
    })}`,
    footerNote:
      "Every file you select is encrypted inside your browser before leaving your device.",
  });

  const textLines = [
    `Gateward: Private upload request (${params.dropboxTitle})`,
    "",
    `${params.senderEmail} invited you to upload files privately without creating an account.`,
    ...(params.customNote?.trim() ? ["", params.customNote.trim()] : []),
    "",
    `Upload deadline: ${expiryText}`,
    `Open upload link: ${safeUrl}`,
  ];

  return {
    to: params.to,
    subject: `Gateward: Secure file upload request: ${params.dropboxTitle}`,
    html,
    text: textLines.join("\n"),
  };
}

export interface TransferBurnedNotificationParams {
  to: string;
  dashboardUrl: string;
  transferId: string;
  reason:
    | "pin_lockout"
    | "burn_after_view"
    | "max_downloads_reached"
    | "operator_takedown";
}

/**
 * Renders a zero-knowledge activity email when a transfer is automatically burned or taken down.
 */
export function renderTransferBurnedNotificationEmail(
  params: TransferBurnedNotificationParams,
): EmailMessage {
  const safeDashboardUrl = assertSafeHttpUrl(params.dashboardUrl);
  const shortId = escapeHtml(params.transferId.slice(0, 8));

  let detailLine: string;
  let subjectTag: string;
  if (params.reason === "pin_lockout") {
    detailLine = `Transfer #${shortId} was automatically deleted after 5 incorrect access PIN attempts.`;
    subjectTag = "deleted after PIN lockout";
  } else if (params.reason === "operator_takedown") {
    detailLine = `Transfer #${shortId} was removed and permanently deleted by a Gateward safety operator.`;
    subjectTag = "removed by safety review";
  } else if (params.reason === "max_downloads_reached") {
    detailLine = `Transfer #${shortId} reached its download limit and its encrypted chunks have been permanently deleted.`;
    subjectTag = "deleted at download limit";
  } else {
    detailLine = `Transfer #${shortId} finished opening and its encrypted chunks have been permanently deleted.`;
    subjectTag = "deleted after viewing";
  }

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Lifecycle update",
    heading: "A transfer was permanently deleted",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        ${detailLine}
      </p>
      ${renderPrimaryCtaButton({
      href: safeDashboardUrl,
      label: "Open workspace",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote: "Manage email alerts anytime in Settings.",
  });

  const text = [
    "Gateward: Transfer permanently deleted",
    "",
    detailLine.replaceAll(shortId, params.transferId.slice(0, 8)),
    `Open workspace: ${safeDashboardUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward: Transfer #${params.transferId.slice(0, 8)} ${subjectTag}`,
    html,
    text,
  };
}

export interface AttestationCompletedNotificationParams {
  to: string;
  dashboardUrl: string;
  transferId: string;
  step: number;
  requiredCount: number;
}

/**
 * Renders a zero-knowledge activity email when a recipient signs a delivery attestation.
 */
export function renderAttestationCompletedNotificationEmail(
  params: AttestationCompletedNotificationParams,
): EmailMessage {
  const safeDashboardUrl = assertSafeHttpUrl(params.dashboardUrl);
  const shortId = escapeHtml(params.transferId.slice(0, 8));
  const progressPhrase =
    params.requiredCount > 1
      ? `Confirmation ${params.step} of ${params.requiredCount} was recorded for transfer #${shortId}.`
      : `A signed delivery confirmation was recorded for transfer #${shortId}.`;

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Sign-off receipt",
    heading: "Signed delivery confirmation recorded",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        ${progressPhrase} Open your workspace to inspect or export the signed receipt.
      </p>
      ${renderPrimaryCtaButton({
      href: safeDashboardUrl,
      label: "View audit & receipts",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote: "Manage email alerts anytime in Settings.",
  });

  const text = [
    "Gateward: Signed delivery confirmation recorded",
    "",
    progressPhrase.replaceAll(shortId, params.transferId.slice(0, 8)),
    `Open workspace: ${safeDashboardUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward: Sign-Off Receipt recorded for transfer #${params.transferId.slice(0, 8)}`,
    html,
    text,
  };
}

export interface ExpirySummaryNotificationParams {
  to: string;
  targetKind: "transfer" | "dropbox";
  targetId: string;
  targetUrl: string;
  remainingRequired?: number;
  totalRequired?: number;
}

/**
 * Renders a zero-knowledge owner summary email when an automated expiry or chase reminder fires.
 */
export function renderExpirySummaryNotificationEmail(
  params: ExpirySummaryNotificationParams,
): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.targetUrl);
  const shortId = escapeHtml(params.targetId.slice(0, 8));
  const hasChecklist =
    params.targetKind === "dropbox" &&
    typeof params.totalRequired === "number" &&
    params.totalRequired > 0 &&
    typeof params.remainingRequired === "number";

  const summaryLine =
    params.targetKind === "transfer"
      ? `An expiration reminder was sent for unviewed transfer #${shortId}.`
      : hasChecklist
        ? `An automatic reminder was sent for File Request #${shortId} (${params.remainingRequired} of ${params.totalRequired} required items remaining).`
        : `An expiration reminder was sent for File Request #${shortId}.`;

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Reminder summary",
    heading: "Automated reminder sent",
    bodyHtml: `
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#475569;">
        ${summaryLine} Gateward does not include filenames, recipient emails, or decryption keys in reminder summaries.
      </p>
      ${renderPrimaryCtaButton({
      href: safeUrl,
      label: params.targetKind === "transfer" ? "Open transfers" : "Open File Requests",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote: "Manage email alerts anytime in Settings.",
  });

  const text = [
    "Gateward: Automated reminder sent",
    "",
    summaryLine.replaceAll(shortId, params.targetId.slice(0, 8)),
    `Open workspace: ${safeUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: `Gateward: Reminder summary for ${params.targetKind} #${params.targetId.slice(0, 8)}`,
    html,
    text,
  };
}

export interface SentinelAlertEmailParams {
  readonly to: string;
  readonly severity: string;
  readonly ruleKey: string | null;
  readonly summary: string;
  readonly targetPrefix?: string | null;
  readonly ipHashPrefix?: string | null;
  readonly riskScore?: number | null;
  readonly containmentAction?: string | null;
  readonly expiresAt?: string | null;
  readonly consoleUrl: string;
}

/**
 * Renders a metadata-only Gateward Sentinel operator alert email (Crisp Light)
 * with strictly masked prefixes and zero filenames, raw IPs, or `#fragment` keys.
 */
export function renderSentinelAlertEmail(
  params: SentinelAlertEmailParams,
): EmailMessage {
  const safeUrl = assertSafeHttpUrl(params.consoleUrl);
  const safeSeverity = escapeHtml(params.severity.toUpperCase());
  const safeSummary = escapeHtml(params.summary);
  const safeRule = params.ruleKey ? escapeHtml(params.ruleKey) : "system.watchdog";

  const detailRows: string[] = [
    `<li><strong>Severity:</strong> ${safeSeverity}</li>`,
    `<li><strong>Rule / Watchdog:</strong> <code style="font-family:monospace;">${safeRule}</code></li>`,
  ];
  const textDetails: string[] = [
    `Severity: ${params.severity.toUpperCase()}`,
    `Rule / Watchdog: ${params.ruleKey ?? "system.watchdog"}`,
  ];

  if (typeof params.riskScore === "number") {
    detailRows.push(`<li><strong>Risk score:</strong> ${params.riskScore}/100</li>`);
    textDetails.push(`Risk score: ${params.riskScore}/100`);
  }
  if (params.targetPrefix) {
    const safePrefix = escapeHtml(params.targetPrefix);
    detailRows.push(
      `<li><strong>Target prefix:</strong> <code style="font-family:monospace;">${safePrefix}</code></li>`,
    );
    textDetails.push(`Target prefix: ${params.targetPrefix}`);
  }
  if (params.ipHashPrefix) {
    const safeIp = escapeHtml(params.ipHashPrefix);
    detailRows.push(
      `<li><strong>IP hash prefix:</strong> <code style="font-family:monospace;">${safeIp}</code></li>`,
    );
    textDetails.push(`IP hash prefix: ${params.ipHashPrefix}`);
  }
  if (params.containmentAction) {
    const safeAction = escapeHtml(params.containmentAction);
    detailRows.push(`<li><strong>Containment:</strong> ${safeAction}</li>`);
    textDetails.push(`Containment: ${params.containmentAction}`);
  }
  if (params.expiresAt) {
    const formattedExp = escapeHtml(formatExpiryUtc(params.expiresAt));
    detailRows.push(`<li><strong>Expires:</strong> ${formattedExp}</li>`);
    textDetails.push(`Expires: ${formatExpiryUtc(params.expiresAt)}`);
  }

  const html = wrapLightEmailLayout({
    orgName: "Gateward Sentinel",
    brandAccentHex: null,
    eyebrow: `Sentinel alert · ${safeSeverity}`,
    heading: "Platform security & health notice",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        ${safeSummary}
      </p>
      <ul style="margin:0 0 20px 0;padding-left:18px;font-size:13px;line-height:1.7;color:#475569;">
        ${detailRows.join("\n")}
      </ul>
      ${renderPrimaryCtaButton({
      href: safeUrl,
      label: "Open Gateward Sentinel",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote:
      "Metadata-only Sentinel alert. Plaintext user payloads, filenames, and #fragment keys are never inspected or included.",
  });

  const text = [
    `Gateward Sentinel [${params.severity.toUpperCase()}]: ${params.summary}`,
    "",
    ...textDetails,
    "",
    `Open Gateward Sentinel: ${safeUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject(
      `Gateward Sentinel [${params.severity.toUpperCase()}]: ${params.ruleKey ?? "Platform notice"}`,
    ),
    html,
    text,
  };
}

/**
 * Always-on security notice sent to a verified user when an authorized Gateward
 * operator resets their authenticator app (TOTP) MFA after Passkey step-up.
 * Never embeds internal ticket notes, operator identity, or IP addresses.
 */
export function renderOperatorTotpResetEmail(params: {
  to: string;
  settingsUrl: string;
}): EmailMessage {
  const safeSettingsUrl = assertSafeHttpUrl(params.settingsUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Security Notice",
    heading: "Authenticator app MFA was reset",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        Two-factor authenticator app (TOTP) protection on your Gateward account was reset by authorized support.
      </p>
      <div style="margin:0 0 18px 0;padding:12px 14px;background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;font-size:13px;line-height:1.5;color:#92400E;">
        <strong>What changed:</strong> All active sign-in sessions and API keys were immediately signed out. Your account password, recovery keys, and client-side encryption keys were not modified.
      </div>
      <p style="margin:0 0 18px 0;font-size:13px;line-height:1.6;color:#475569;">
        Sign back in and re-enroll an Authenticator App or Passkey in Account Settings right away. If you did not request this reset, rotate your password and contact security@gateward.dev immediately.
      </p>
      ${renderPrimaryCtaButton({
      href: safeSettingsUrl,
      label: "Open MFA Settings",
      accentHex: DEFAULT_BRAND_ACCENT,
    })}`,
    footerNote:
      "Always-on account security notification from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    "Gateward Account Security Notice: Authenticator app MFA was reset.",
    "",
    "Two-factor authenticator app (TOTP) protection on your Gateward account was reset by authorized support.",
    "All active sign-in sessions and API keys were signed out. Your password, recovery keys, and encryption keys were untouched.",
    "",
    `Re-enroll MFA in Settings: ${safeSettingsUrl}`,
    "If you did not request this reset, change your password and contact security@gateward.dev immediately.",
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject(
      "Gateward security notice: Authenticator app MFA was reset",
    ),
    html,
    text,
  };
}

function formatPlanTierDisplayName(tier: PlanTier): string {
  switch (tier) {
    case "pro":
      return "Pro";
    case "team":
      return "Team";
    case "free":
      return "Free";
  }
}

export function renderOperatorAccountDeletedEmail(params: {
  to: string;
  contactUrl: string;
}): EmailMessage {
  const safeContactUrl = assertSafeHttpUrl(params.contactUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Update",
    heading: "Your Gateward account has been deleted",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        Your Gateward account and its associated encrypted transfers, File Requests, and Client Rooms have been permanently deleted.
      </p>
      <div style="margin:0 0 18px 0;padding:12px 14px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:13px;line-height:1.5;color:#475569;">
        <strong>What changed:</strong> Active sign-in sessions were ended, stored ciphertext was purged, and any active billing subscription was cancelled.
      </div>
      <p style="margin:0 0 18px 0;font-size:13px;line-height:1.6;color:#475569;">
        If you have any questions about this account removal, please contact our team.
      </p>
      ${renderPrimaryCtaButton({
        href: safeContactUrl,
        label: "Contact Support",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}`,
    footerNote:
      "Automated account notice from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    "Your Gateward account has been deleted.",
    "",
    "Your Gateward account and its associated encrypted transfers, File Requests, and Client Rooms have been permanently deleted.",
    "Active sign-in sessions were ended, stored ciphertext was purged, and any active billing subscription was cancelled.",
    "",
    `Contact Support: ${safeContactUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject("Your Gateward account has been deleted"),
    html,
    text,
  };
}

export function renderOperatorPlanUpdatedEmail(params: {
  to: string;
  effectivePlanTier: PlanTier;
  overrideTier: PlanTier | null;
  expiresAt: string | null;
  billingUrl: string;
}): EmailMessage {
  const safeBillingUrl = assertSafeHttpUrl(params.billingUrl);
  const effectiveLabel = formatPlanTierDisplayName(params.effectivePlanTier);
  const overrideLabel = params.overrideTier
    ? formatPlanTierDisplayName(params.overrideTier)
    : null;
  const formattedExpiry = params.expiresAt
    ? formatExpiryUtc(params.expiresAt)
    : null;

  const subject = overrideLabel
    ? `Your Gateward plan has been updated to ${overrideLabel}`
    : "Your Gateward plan has been updated";
  const heading = overrideLabel
    ? `Your plan is now set to ${overrideLabel}`
    : `Your workspace plan is now ${effectiveLabel}`;

  const introLine = overrideLabel
    ? `An authorized Gateward administrator has approved a ${overrideLabel} plan access update for your account.`
    : `An authorized Gateward administrator has updated your account back to your standard ${effectiveLabel} plan.`;

  const detailLine =
    overrideLabel && formattedExpiry
      ? `Your active ${overrideLabel} access is active through ${formattedExpiry}.`
      : `Your current active plan tier is ${effectiveLabel}.`;

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Plan Update",
    heading,
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        ${escapeHtml(introLine)}
      </p>
      <div style="margin:0 0 18px 0;padding:12px 14px;background-color:#EEF2FF;border:1px solid #C7D2FE;border-radius:8px;font-size:13px;line-height:1.5;color:#312E81;">
        <strong>Plan status:</strong> ${escapeHtml(detailLine)}
      </div>
      <p style="margin:0 0 18px 0;font-size:13px;line-height:1.6;color:#475569;">
        Open Billing in your Gateward workspace to review your updated limits, storage allowances, and features.
      </p>
      ${renderPrimaryCtaButton({
        href: safeBillingUrl,
        label: "View Plan & Billing",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}`,
    footerNote:
      "Automated account notice from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    `${heading}.`,
    "",
    introLine,
    detailLine,
    "",
    `View Plan & Billing: ${safeBillingUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject(subject),
    html,
    text,
  };
}

export function renderOperatorAccountSuspendedEmail(params: {
  to: string;
  contactUrl: string;
}): EmailMessage {
  const safeContactUrl = assertSafeHttpUrl(params.contactUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Security Notice",
    heading: "Your Gateward account has been suspended",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        Access to your Gateward account has been temporarily suspended by an administrator.
      </p>
      <div style="margin:0 0 18px 0;padding:12px 14px;background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;font-size:13px;line-height:1.5;color:#92400E;">
        <strong>What changed:</strong> Active sign-in sessions and API keys were immediately signed out while your account remains suspended.
      </div>
      <p style="margin:0 0 18px 0;font-size:13px;line-height:1.6;color:#475569;">
        If you believe this happened in error or want to request a review, contact our team below.
      </p>
      ${renderPrimaryCtaButton({
        href: safeContactUrl,
        label: "Contact Support",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}`,
    footerNote:
      "Always-on account security notification from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    "Your Gateward account has been suspended.",
    "",
    "Access to your Gateward account has been temporarily suspended by an administrator.",
    "Active sign-in sessions and API keys were immediately signed out.",
    "",
    `Contact Support: ${safeContactUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject("Your Gateward account has been suspended"),
    html,
    text,
  };
}

export function renderOperatorAccountRestoredEmail(params: {
  to: string;
  loginUrl: string;
}): EmailMessage {
  const safeLoginUrl = assertSafeHttpUrl(params.loginUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Update",
    heading: "Your Gateward account has been restored",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        The temporary suspension on your Gateward account has been lifted. Your account is active and ready to sign in.
      </p>
      ${renderPrimaryCtaButton({
        href: safeLoginUrl,
        label: "Sign in to Gateward",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}`,
    footerNote:
      "Automated account notice from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    "Your Gateward account has been restored.",
    "",
    "The temporary suspension on your Gateward account has been lifted. Your account is active and ready to sign in.",
    "",
    `Sign in to Gateward: ${safeLoginUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject("Your Gateward account has been restored"),
    html,
    text,
  };
}

export function renderOperatorSessionsRevokedEmail(params: {
  to: string;
  loginUrl: string;
}): EmailMessage {
  const safeLoginUrl = assertSafeHttpUrl(params.loginUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Security Notice",
    heading: "Your Gateward sessions were signed out",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        As a security precaution, an authorized Gateward administrator signed out all active sessions and revoked active API keys on your account.
      </p>
      <p style="margin:0 0 18px 0;font-size:13px;line-height:1.6;color:#475569;">
        Your password, recovery key, and browser encryption keys were not modified. Sign back in when you are ready to continue.
      </p>
      ${renderPrimaryCtaButton({
        href: safeLoginUrl,
        label: "Sign back in",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}`,
    footerNote:
      "Always-on account security notification from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    "Your Gateward sessions were signed out.",
    "",
    "As a security precaution, an authorized Gateward administrator signed out all active sessions and revoked active API keys on your account.",
    "Your password, recovery key, and browser encryption keys were not modified.",
    "",
    `Sign back in: ${safeLoginUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject("Your Gateward sessions were signed out"),
    html,
    text,
  };
}

export function renderOperatorEmailVerifiedEmail(params: {
  to: string;
  workspaceUrl: string;
}): EmailMessage {
  const safeWorkspaceUrl = assertSafeHttpUrl(params.workspaceUrl);

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Account Update",
    heading: "Your email address has been verified",
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        An authorized Gateward administrator verified your email address, so your workspace and delivery features are ready to use.
      </p>
      ${renderPrimaryCtaButton({
        href: safeWorkspaceUrl,
        label: "Open Workspace",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}`,
    footerNote:
      "Automated account notice from Gateward. Cannot be disabled via email preferences.",
  });

  const text = [
    "Your Gateward email address has been verified.",
    "",
    "An authorized Gateward administrator verified your email address, so your workspace and delivery features are ready to use.",
    "",
    `Open Workspace: ${safeWorkspaceUrl}`,
  ].join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject("Your Gateward email address has been verified"),
    html,
    text,
  };
}

export function renderWelcomeAccountEmail(params: {
  to: string;
  firstName?: string | null;
  workspaceUrl: string;
  helpUrl: string;
  trialCode?: {
    code: string;
    planTier: "pro" | "team";
    durationDays: number;
    expiresAt?: string | null;
    redeemUrl: string;
  } | null;
}): EmailMessage {
  const safeWorkspaceUrl = assertSafeHttpUrl(params.workspaceUrl);
  const safeHelpUrl = assertSafeHttpUrl(params.helpUrl);
  const cleanFirstName = params.firstName?.trim() ?? "";
  const heading = cleanFirstName
    ? `Welcome to Gateward, ${cleanFirstName}`
    : "Welcome to Gateward";

  const trial = params.trialCode ?? null;
  const trialTierLabel = trial?.planTier === "team" ? "Team" : "Pro";
  const trialExpiryText = trial?.expiresAt
    ? `Redeem by ${new Date(trial.expiresAt).toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        year: "numeric",
      })} (UTC).`
    : "Single-use code locked to your account.";
  const safeRedeemUrl = trial ? assertSafeHttpUrl(trial.redeemUrl) : null;

  const trialBlockHtml =
    trial && safeRedeemUrl
      ? `
      <div style="margin:0 0 18px 0;padding:16px;background-color:#EEF2FF;border:1px solid #C7D2FE;border-radius:10px;">
        <p style="margin:0 0 6px 0;font-size:13px;font-weight:600;color:#312E81;">
          Your free ${trial.durationDays}-day ${trialTierLabel} trial code
        </p>
        <p style="margin:0 0 10px 0;font-size:13px;line-height:1.5;color:#3730A3;">
          Activate ${trial.durationDays} days of Gateward ${trialTierLabel} at no cost. This single-use code is locked exclusively to your account. ${escapeHtml(trialExpiryText)}
        </p>
        <div style="margin:0 0 12px 0;padding:10px 14px;background-color:#FFFFFF;border:1px solid #C7D2FE;border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:16px;font-weight:700;letter-spacing:0.06em;color:#0A2540;text-align:center;">
          ${escapeHtml(trial.code)}
        </div>
        <p style="margin:0;text-align:center;">
          <a href="${escapeHtml(safeRedeemUrl)}" style="display:inline-block;padding:8px 16px;background-color:#4F46E5;color:#FFFFFF;font-size:13px;font-weight:600;text-decoration:none;border-radius:8px;">
            Redeem in Billing
          </a>
        </p>
      </div>`
      : "";

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Welcome to Gateward",
    heading,
    bodyHtml: `
      <p style="margin:0 0 14px 0;font-size:14px;line-height:1.6;color:#0A2540;">
        Your zero-knowledge Gateward workspace is ready. Every file, note, and label is encrypted inside your browser before it leaves your device.
      </p>
      ${trialBlockHtml}
      <div style="margin:0 0 18px 0;padding:12px 14px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:13px;line-height:1.6;color:#475569;">
        <strong>Quick ways to get started:</strong><br />
        &bull; <strong>Send:</strong> Share files, passwords, or notes with auto-deleting links or 6-digit email verification.<br />
        &bull; <strong>File Requests:</strong> Collect client documents or phone camera scans without requiring logins.<br />
        &bull; <strong>Client Rooms:</strong> Open a temporary two-way encrypted room to work through active files together.
      </div>
      <div style="margin:0 0 18px 0;padding:12px 14px;background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;font-size:13px;line-height:1.5;color:#92400E;">
        <strong>Keep your Recovery Key safe:</strong> Gateward cannot reset your encrypted account keys without your Recovery Key or an enrolled passkey. Store the key file you downloaded in a safe place.
      </div>
      ${renderPrimaryCtaButton({
        href: safeWorkspaceUrl,
        label: "Open Workspace",
        accentHex: DEFAULT_BRAND_ACCENT,
      })}
      <p style="margin:14px 0 0 0;font-size:12px;line-height:1.5;color:#64748B;">
        Have questions? Visit our <a href="${escapeHtml(safeHelpUrl)}" style="color:#4F46E5;text-decoration:underline;">Help Center</a> anytime.
      </p>`,
    footerNote:
      "You are receiving this because you created a new Gateward account.",
  });

  const textLines = [
    `${heading}.`,
    "",
    "Your zero-knowledge Gateward workspace is ready. Every file, note, and label is encrypted inside your browser before it leaves your device.",
    "",
  ];
  if (trial && safeRedeemUrl) {
    textLines.push(
      `Your free ${trial.durationDays}-day ${trialTierLabel} trial code: ${trial.code}`,
      `This single-use code is locked to your account. ${trialExpiryText}`,
      `Redeem in Billing: ${safeRedeemUrl}`,
      "",
    );
  }
  textLines.push(
    "Quick ways to get started:",
    "- Send: Share files, passwords, or notes with auto-deleting links or 6-digit email verification.",
    "- File Requests: Collect client documents or phone camera scans without requiring logins.",
    "- Client Rooms: Open a temporary two-way encrypted room to work through active files together.",
    "",
    "Important: Keep the Recovery Key you downloaded at signup in a safe place.",
    "",
    `Open Workspace: ${safeWorkspaceUrl}`,
    `Help Center: ${safeHelpUrl}`,
  );
  const text = textLines.join("\n");

  return {
    to: params.to,
    subject: sanitizeEmailSubject("Welcome to Gateward"),
    html,
    text,
  };
}

export type BetaFeedbackCategory =
  | "bug"
  | "feature"
  | "ux"
  | "general"
  | "early_access";

const BETA_FEEDBACK_CATEGORY_LABELS: Readonly<
  Record<BetaFeedbackCategory, string>
> = {
  bug: "Bug report",
  feature: "Feature idea",
  ux: "UX & design",
  general: "General feedback",
  early_access: "Early access request",
};

export function renderBetaFeedbackEmail(params: {
  to: string;
  category: BetaFeedbackCategory;
  rating: number | null;
  message: string;
  replyEmail: string | null;
  accountUserId: string | null;
  accountPlanTier: string | null;
  pagePath: string | null;
  submittedAtIso: string;
}): EmailMessage {
  const categoryLabel =
    BETA_FEEDBACK_CATEGORY_LABELS[params.category] ?? "General feedback";
  const ratingText =
    typeof params.rating === "number" && Number.isFinite(params.rating)
      ? `${params.rating} / 5`
      : "Not rated";
  const safeReply = params.replyEmail?.trim() || "Not provided";
  const safePath = params.pagePath?.trim() || "Not specified";
  const accountSummary = params.accountUserId
    ? `Signed-in user (${params.accountUserId}${params.accountPlanTier ? ` · ${params.accountPlanTier}` : ""})`
    : "Guest / public visitor";
  const safeMessageHtml = escapeHtml(params.message.trim()).replaceAll(
    "\n",
    "<br />",
  );

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow: "Gateward Open Beta Feedback",
    heading: `New ${categoryLabel.toLowerCase()}`,
    bodyHtml: `
      <div style="margin:0 0 16px 0;padding:14px 16px;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:13px;line-height:1.65;color:#0A2540;">
        <strong>Category:</strong> ${escapeHtml(categoryLabel)}<br />
        <strong>Rating:</strong> ${escapeHtml(ratingText)}<br />
        <strong>Reply email:</strong> ${escapeHtml(safeReply)}<br />
        <strong>Account:</strong> ${escapeHtml(accountSummary)}<br />
        <strong>Page:</strong> ${escapeHtml(safePath)}<br />
        <strong>Submitted:</strong> ${escapeHtml(params.submittedAtIso)}
      </div>
      <div style="margin:0;padding:16px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:8px;font-size:14px;line-height:1.65;color:#0A2540;">
        ${safeMessageHtml}
      </div>`,
    footerNote:
      "Submitted via Gateward Free Open Beta feedback form.",
  });

  const text = [
    `New Gateward Open Beta Feedback (${categoryLabel})`,
    "",
    `Category: ${categoryLabel}`,
    `Rating: ${ratingText}`,
    `Reply email: ${safeReply}`,
    `Account: ${accountSummary}`,
    `Page: ${safePath}`,
    `Submitted: ${params.submittedAtIso}`,
    "",
    "Message:",
    params.message.trim(),
  ].join("\n");

  const subject = sanitizeEmailSubject(
    `[Gateward Beta] ${categoryLabel}${params.rating ? ` (${params.rating}/5)` : ""}`,
  );

  return {
    to: params.to,
    subject,
    html,
    text,
  };
}

export type OperatorAnnouncementCategory =
  | "announcement"
  | "product_update"
  | "maintenance"
  | "security";

const ANNOUNCEMENT_EYEBROWS: Readonly<
  Record<OperatorAnnouncementCategory, string>
> = {
  announcement: "Gateward announcement",
  product_update: "Product update",
  maintenance: "Maintenance notice",
  security: "Security advisory",
};

export interface OperatorAnnouncementEmailParams {
  to: string;
  category: OperatorAnnouncementCategory;
  subject: string;
  heading?: string | null;
  body: string;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
}

/**
 * Renders a Crisp Light platform announcement email sent from Gateward Sentinel.
 * Escapes all message content into safe paragraph blocks and validates optional CTA URLs.
 */
export function renderOperatorAnnouncementEmail(
  params: OperatorAnnouncementEmailParams,
): EmailMessage {
  const safeSubject = sanitizeEmailSubject(params.subject);
  const headingText = params.heading?.trim() || safeSubject;
  const eyebrow =
    ANNOUNCEMENT_EYEBROWS[params.category] ?? ANNOUNCEMENT_EYEBROWS.announcement;

  const trimmedBody = params.body.trim();
  const paragraphs = trimmedBody
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  const paragraphsHtml = (paragraphs.length > 0 ? paragraphs : [trimmedBody])
    .map((block, index, all) => {
      const marginBottom = index === all.length - 1 ? 0 : 14;
      const safeParagraph = escapeHtml(block).replaceAll("\n", "<br />");
      return `<p style="margin:0 0 ${marginBottom}px 0;font-size:14px;line-height:1.65;color:#475569;">${safeParagraph}</p>`;
    })
    .join("");

  const trimmedCtaLabel = params.ctaLabel?.trim() || "";
  const trimmedCtaUrl = params.ctaUrl?.trim() || "";
  let ctaHtml = "";
  let safeCtaUrl: string | null = null;
  if (trimmedCtaLabel && trimmedCtaUrl) {
    safeCtaUrl = assertSafeHttpUrl(trimmedCtaUrl);
    ctaHtml = `<div style="margin-top:20px;">${renderPrimaryCtaButton({
      href: safeCtaUrl,
      label: trimmedCtaLabel,
      accentHex: DEFAULT_BRAND_ACCENT,
    })}</div>`;
  }

  const html = wrapLightEmailLayout({
    orgName: null,
    brandAccentHex: null,
    eyebrow,
    heading: headingText,
    bodyHtml: `${paragraphsHtml}${ctaHtml}`,
    footerNote:
      "You are receiving this notice regarding your Gateward account.",
  });

  const textLines = [
    `${eyebrow}: ${headingText}`,
    "",
    trimmedBody,
    ...(safeCtaUrl && trimmedCtaLabel
      ? ["", `${trimmedCtaLabel}: ${safeCtaUrl}`]
      : []),
    "",
    "You are receiving this notice regarding your Gateward account.",
  ];

  return {
    to: params.to,
    subject: safeSubject,
    html,
    text: textLines.join("\n"),
  };
}