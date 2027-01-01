import { query } from "@/lib/db";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { sendEmail, type EmailMessage } from "@/lib/email/mailer";
import { enqueueJob } from "@/lib/jobs/worker";
import { getSystemSettings } from "@/lib/operator/settings";
import {
  renderAttestationCompletedNotificationEmail,
  renderDropboxSubmissionNotificationEmail,
  renderExpirySummaryNotificationEmail,
  renderRoomItemNotificationEmail,
  renderTransferBurnedNotificationEmail,
  renderTransferViewedNotificationEmail,
} from "@/lib/email/templates";

export type NotificationPreferenceEvent =
  | "transfer_viewed"
  | "transfer_burned"
  | "dropbox_submission"
  | "attestation_completed"
  | "room_item"
  | "expiry_summary";

export type SecurityCriticalEmailKind =
  | "email_verification"
  | "password_reset"
  | "split_key_otp"
  | "split_key_handoff"
  | "org_invite"
  | "contact_drop"
  | "operator_totp_reset"
  | "operator_account_action";

export interface UserNotificationPreferences {
  readonly notify_on_transfer_viewed: boolean;
  readonly notify_on_transfer_burned: boolean;
  readonly notify_on_dropbox_submission: boolean;
  readonly notify_on_attestation_completed: boolean;
  readonly notify_on_room_item: boolean;
  readonly notify_on_expiry_summary: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: UserNotificationPreferences = {
  notify_on_transfer_viewed: true,
  notify_on_transfer_burned: true,
  notify_on_dropbox_submission: true,
  notify_on_attestation_completed: true,
  notify_on_room_item: true,
  notify_on_expiry_summary: true,
};

export const NOTIFICATION_EVENT_PREF_COLUMN: Record<
  NotificationPreferenceEvent,
  keyof UserNotificationPreferences
> = {
  transfer_viewed: "notify_on_transfer_viewed",
  transfer_burned: "notify_on_transfer_burned",
  dropbox_submission: "notify_on_dropbox_submission",
  attestation_completed: "notify_on_attestation_completed",
  room_item: "notify_on_room_item",
  expiry_summary: "notify_on_expiry_summary",
};

/**
 * Evaluates whether a configurable activity email should be delivered for a user.
 * Missing preference fields safely default to `true` (matching DB defaults).
 */
export function isNotificationEventEnabled(
  event: NotificationPreferenceEvent,
  preferences?: Partial<UserNotificationPreferences> | null,
): boolean {
  const column = NOTIFICATION_EVENT_PREF_COLUMN[event];
  const value = preferences?.[column];
  return value !== false;
}

const SECURITY_CRITICAL_EMAIL_KINDS: ReadonlySet<SecurityCriticalEmailKind> =
  new Set([
    "email_verification",
    "password_reset",
    "split_key_otp",
    "split_key_handoff",
    "org_invite",
    "contact_drop",
    "operator_totp_reset",
    "operator_account_action",
  ]);

/**
 * Security-critical and explicit delivery emails cannot be muted by activity preferences.
 */
export function isSecurityEmailAlwaysEnabled(
  kind: SecurityCriticalEmailKind,
): boolean {
  return SECURITY_CRITICAL_EMAIL_KINDS.has(kind);
}

export interface OperatorEmailNotificationResult {
  readonly delivered: boolean;
  readonly queuedForRetry: boolean;
  readonly error: string | null;
}

function sanitizeEmailDeliveryError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "Email delivery failed.";
  const cleaned = raw
    .replace(/\S+@\S+/g, "[redacted]")
    .replace(/\bre_[A-Za-z0-9_]{6,}/g, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 160);
  return cleaned || "Email delivery failed.";
}

/**
 * Dispatches an always-on notification email for an approved Sentinel operator account action.
 * Never throws so SMTP/provider errors cannot abort or roll back an operator action response,
 * while surfacing sanitized delivery/retry/error state back to Sentinel.
 */
export async function sendOperatorUserNotificationEmail(
  message: EmailMessage,
): Promise<OperatorEmailNotificationResult> {
  try {
    await sendEmail(message);
    return { delivered: true, queuedForRetry: false, error: null };
  } catch (err) {
    const errorMessage = sanitizeEmailDeliveryError(err);
    try {
      await enqueueJob(
        "email.send",
        {
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
        },
        { maxAttempts: 5 },
      );
      return {
        delivered: false,
        queuedForRetry: true,
        error: errorMessage,
      };
    } catch {
      return {
        delivered: false,
        queuedForRetry: false,
        error: errorMessage,
      };
    }
  }
}

export const NOTIFICATION_FANOUT_CONCURRENCY = 5;

/**
 * Fans out notification work with bounded concurrency and per-item error isolation
 * so one failed/slow recipient delivery never aborts or stalls remaining recipients.
 */
export async function fanOutNotifications<T>(
  items: readonly T[],
  worker: (item: T) => Promise<void>,
  concurrency: number = NOTIFICATION_FANOUT_CONCURRENCY,
): Promise<void> {
  if (items.length === 0) {
    return;
  }
  const poolSize = Math.min(items.length, Math.max(1, Math.floor(concurrency)));
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      try {
        await worker(items[idx]!);
      } catch {
        // Isolate per-recipient notification failures.
      }
    }
  }

  await Promise.all(Array.from({ length: poolSize }, () => runWorker()));
}

function isInternalBindHost(host: string): boolean {
  const cleanHost = host.split(":")[0]?.trim().toLowerCase() ?? "";
  return (
    cleanHost === "0.0.0.0" ||
    cleanHost === "127.0.0.1" ||
    cleanHost === "localhost" ||
    cleanHost === "::1" ||
    cleanHost === "[::1]"
  );
}

export function resolveNotificationOrigin(request?: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(configured)
        ? configured
        : `https://${configured}`;
      const parsed = new URL(withScheme);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Ignore invalid configured NEXT_PUBLIC_APP_URL and fall back below.
    }
  }

  if (request && process.env.NODE_ENV !== "production") {
    const forwardedHost = request.headers
      .get("x-forwarded-host")
      ?.split(",")[0]
      ?.trim();
    const hostHeader =
      forwardedHost || request.headers.get("host")?.split(",")[0]?.trim();
    if (hostHeader && !isInternalBindHost(hostHeader)) {
      const rawProto = request.headers
        .get("x-forwarded-proto")
        ?.split(",")[0]
        ?.trim()
        .toLowerCase();
      const proto =
        rawProto === "http" || rawProto === "https" ? rawProto : "https";
      try {
        return new URL(`${proto}://${hostHeader}`).origin;
      } catch {
        // Ignore malformed host header and fall back to request.url.
      }
    }

    try {
      const reqUrl = new URL(request.url);
      if (!isInternalBindHost(reqUrl.host)) {
        return reqUrl.origin;
      }
    } catch {
      // Fall through to safe default.
    }
  }

  return process.env.NODE_ENV === "production"
    ? "https://gateward.dev"
    : "http://localhost:3000";
}

/**
 * Dispatches a fire-and-forget transfer-viewed alert when the sender opted in.
 */
export function dispatchTransferViewedNotification(params: {
  request: Request;
  senderId: string;
  transferId: string;
  burnAfterView: boolean;
}): void {
  const origin = resolveNotificationOrigin(params.request);
  void (async () => {
    if ((await getSystemSettings()).nonCriticalEmailsPaused) {
      return;
    }
    const res = await query<{
      email: string;
      notify_on_transfer_viewed: boolean;
    }>(
      `SELECT email, notify_on_transfer_viewed
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [params.senderId],
    );
    const sender = res.rows[0];
    if (
      !sender ||
      !isNotificationEventEnabled("transfer_viewed", sender)
    ) {
      return;
    }
    await sendEmailWithRetryFallback(
      renderTransferViewedNotificationEmail({
        to: sender.email,
        dashboardUrl: `${origin}/app`,
        transferId: params.transferId,
        burnAfterView: params.burnAfterView,
      }),
    );
  })().catch(() => undefined);
}

/**
 * Dispatches a fire-and-forget transfer-burned alert (PIN lockout, burn-after-view purge,
 * or operator takedown) when the sender opted in.
 */
export function dispatchTransferBurnedNotification(params: {
  request?: Request;
  origin?: string;
  senderId: string;
  transferId: string;
  reason:
    | "pin_lockout"
    | "burn_after_view"
    | "max_downloads_reached"
    | "operator_takedown";
}): void {
  const origin =
    params.origin?.replace(/\/+$/, "") ??
    resolveNotificationOrigin(params.request);
  void (async () => {
    if ((await getSystemSettings()).nonCriticalEmailsPaused) {
      return;
    }
    const res = await query<{
      email: string;
      notify_on_transfer_burned: boolean;
    }>(
      `SELECT email, notify_on_transfer_burned
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [params.senderId],
    );
    const sender = res.rows[0];
    if (
      !sender ||
      !isNotificationEventEnabled("transfer_burned", sender)
    ) {
      return;
    }
    await sendEmailWithRetryFallback(
      renderTransferBurnedNotificationEmail({
        to: sender.email,
        dashboardUrl: `${origin}/app`,
        transferId: params.transferId,
        reason: params.reason,
      }),
    );
  })().catch(() => undefined);
}

/**
 * Dispatches fire-and-forget dropbox-submission alerts to opted-in owners/org members.
 */
export function dispatchDropboxSubmissionNotification(params: {
  request: Request;
  dropboxId: string;
}): void {
  const origin = resolveNotificationOrigin(params.request);
  void (async () => {
    if ((await getSystemSettings()).nonCriticalEmailsPaused) {
      return;
    }
    const boxRes = await query<{
      title: string;
      owner_id: string;
      organization_id: string | null;
    }>(
      `SELECT title, owner_id, organization_id
       FROM dropboxes
       WHERE id = $1
       LIMIT 1`,
      [params.dropboxId],
    );
    const box = boxRes.rows[0];
    if (!box) {
      return;
    }

    const recipientsRes = box.organization_id
      ? await query<{ email: string }>(
          `SELECT DISTINCT u.email
           FROM organization_members om
           JOIN users u ON u.id = om.user_id
           WHERE om.organization_id = $1
             AND om.status = 'active'
             AND u.notify_on_dropbox_submission = TRUE`,
          [box.organization_id],
        )
      : await query<{ email: string }>(
          `SELECT email
           FROM users
           WHERE id = $1
             AND notify_on_dropbox_submission = TRUE
           LIMIT 1`,
          [box.owner_id],
        );

    const dropboxesUrl = `${origin}/app/dropboxes`;
    await fanOutNotifications(recipientsRes.rows, async (recipient) => {
      await sendEmailWithRetryFallback(
        renderDropboxSubmissionNotificationEmail({
          to: recipient.email,
          dropboxesUrl,
          dropboxTitle: box.title,
        }),
      );
    });
  })().catch(() => undefined);
}

/**
 * Dispatches fire-and-forget attestation-completed alerts to opted-in transfer owners/admins.
 */
export function dispatchAttestationCompletedNotification(params: {
  request: Request;
  senderId: string | null;
  organizationId: string | null;
  transferId: string;
  step: number;
  requiredCount: number;
}): void {
  const origin = resolveNotificationOrigin(params.request);
  void (async () => {
    if ((await getSystemSettings()).nonCriticalEmailsPaused) {
      return;
    }
    const recipientsRes = params.organizationId
      ? await query<{ email: string }>(
          `SELECT DISTINCT u.email
           FROM organization_members om
           JOIN users u ON u.id = om.user_id
           WHERE om.organization_id = $1
             AND om.status = 'active'
             AND om.role IN ('owner', 'admin')
             AND u.notify_on_attestation_completed = TRUE`,
          [params.organizationId],
        )
      : params.senderId
        ? await query<{ email: string }>(
            `SELECT email
             FROM users
             WHERE id = $1
               AND notify_on_attestation_completed = TRUE
             LIMIT 1`,
            [params.senderId],
          )
        : { rows: [] as Array<{ email: string }> };

    const dashboardUrl = `${origin}/app/audit`;
    await fanOutNotifications(recipientsRes.rows, async (recipient) => {
      await sendEmailWithRetryFallback(
        renderAttestationCompletedNotificationEmail({
          to: recipient.email,
          dashboardUrl,
          transferId: params.transferId,
          step: params.step,
          requiredCount: params.requiredCount,
        }),
      );
    });
  })().catch(() => undefined);
}

/**
 * Dispatches fire-and-forget exchange-room item alerts to opted-in participants (excluding author).
 */
export function dispatchRoomItemNotification(params: {
  request: Request;
  roomId: string;
  creatorUserId: string;
  organizationId: string | null;
  excludeUserId: string | null;
  itemKind: "note" | "file";
}): void {
  const origin = resolveNotificationOrigin(params.request);
  void (async () => {
    if ((await getSystemSettings()).nonCriticalEmailsPaused) {
      return;
    }
    const recipientsRes = params.organizationId
      ? await query<{ id: string; email: string }>(
          `SELECT DISTINCT u.id, u.email
           FROM organization_members om
           JOIN users u ON u.id = om.user_id
           WHERE om.organization_id = $1
             AND om.status = 'active'
             AND u.notify_on_room_item = TRUE`,
          [params.organizationId],
        )
      : await query<{ id: string; email: string }>(
          `SELECT id, email
           FROM users
           WHERE id = $1
             AND notify_on_room_item = TRUE
           LIMIT 1`,
          [params.creatorUserId],
        );

    const roomsUrl = `${origin}/app/rooms`;
    await fanOutNotifications(
      recipientsRes.rows.filter((r) => r.id !== params.excludeUserId),
      async (recipient) => {
        await sendEmailWithRetryFallback(
          renderRoomItemNotificationEmail({
            to: recipient.email,
            roomsUrl,
            itemKind: params.itemKind,
          }),
        );
      },
    );
  })().catch(() => undefined);
}

/**
 * Dispatches a fire-and-forget expiry/chase summary alert to an opted-in transfer/dropbox owner.
 */
export function dispatchExpirySummaryNotification(params: {
  origin: string;
  userId: string;
  targetKind: "transfer" | "dropbox";
  targetId: string;
  remainingRequired?: number;
  totalRequired?: number;
}): void {
  const origin = params.origin.replace(/\/+$/, "");
  void (async () => {
    if ((await getSystemSettings()).nonCriticalEmailsPaused) {
      return;
    }
    const res = await query<{
      email: string;
      notify_on_expiry_summary: boolean;
    }>(
      `SELECT email, notify_on_expiry_summary
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [params.userId],
    );
    const owner = res.rows[0];
    if (
      !owner ||
      !isNotificationEventEnabled("expiry_summary", owner)
    ) {
      return;
    }

    const targetUrl =
      params.targetKind === "transfer"
        ? `${origin}/app`
        : `${origin}/app/dropboxes`;

    await sendEmailWithRetryFallback(
      renderExpirySummaryNotificationEmail({
        to: owner.email,
        targetKind: params.targetKind,
        targetId: params.targetId,
        targetUrl,
        remainingRequired: params.remainingRequired,
        totalRequired: params.totalRequired,
      }),
    );
  })().catch(() => undefined);
}
