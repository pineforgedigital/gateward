import { query } from "@/lib/db";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import {
  renderDropboxSubmissionNotificationEmail,
  renderRoomItemNotificationEmail,
  renderTransferViewedNotificationEmail,
} from "@/lib/email/templates";

function resolveNotificationOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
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
    if (!sender || !sender.notify_on_transfer_viewed) {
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
 * Dispatches fire-and-forget dropbox-submission alerts to opted-in owners/org members.
 */
export function dispatchDropboxSubmissionNotification(params: {
  request: Request;
  dropboxId: string;
}): void {
  const origin = resolveNotificationOrigin(params.request);
  void (async () => {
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
    await Promise.all(
      recipientsRes.rows.map((recipient) =>
        sendEmailWithRetryFallback(
          renderDropboxSubmissionNotificationEmail({
            to: recipient.email,
            dropboxesUrl,
            dropboxTitle: box.title,
          }),
        ),
      ),
    );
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
    await Promise.all(
      recipientsRes.rows
        .filter((r) => r.id !== params.excludeUserId)
        .map((recipient) =>
          sendEmailWithRetryFallback(
            renderRoomItemNotificationEmail({
              to: recipient.email,
              roomsUrl,
              itemKind: params.itemKind,
            }),
          ),
        ),
    );
  })().catch(() => undefined);
}
