import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { hasAcceptedContactPair } from "@/lib/contacts/queries";
import { contactDropCompleteSchema } from "@/lib/contacts/validation";
import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderContactDropNotificationEmail } from "@/lib/email/templates";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import {
  persistVerifiedChunks,
  verifyTransferChunksInStorage,
} from "@/lib/storage/verify-chunks";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  decodeEncryptedLabelBase64Url,
  decodeEncryptedMetadataBase64Url,
  transferIdSchema,
} from "@/lib/transfers/validation";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class ContactDropNotFoundError extends Error {}
class ContactPairRevokedError extends Error {}

interface PendingContactDropRow {
  id: string;
  recipient_id: string | null;
  burn_after_view: boolean;
  chunk_count: number;
  total_size_bytes: string;
}

interface CompletedContactDropRow {
  id: string;
  recipient_id: string;
  burn_after_view: boolean;
  expires_at: Date;
}

interface NotificationPartyRow {
  sender_email: string;
  org_name: string | null;
  brand_accent_hex: string | null;
  recipient_email: string;
}

function resolveAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;
  const scopeDenied = assertApiKeyOrgAccess(session, null);
  if (scopeDenied) return scopeDenied;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid transfer identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = contactDropCompleteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid contact drop completion payload.",
      },
      400,
    );
  }

  const {
    ephemeral_public_key,
    wrapped_mtk,
    recipient_key_version,
    encrypted_metadata,
    encrypted_sender_label,
    notify_recipient_email,
  } = parsed.data;
  const encryptedSenderLabelBuf = encrypted_sender_label
    ? decodeEncryptedLabelBase64Url(encrypted_sender_label)
    : null;

  if (notify_recipient_email) {
    const limited = await enforceUserRateLimit(
      session.user.id,
      RATE_LIMITS.sendEmail,
    );
    if (limited) return limited;
  }

  const preCheckRes = await query<PendingContactDropRow>(
    `SELECT id, recipient_id, burn_after_view, chunk_count, total_size_bytes
     FROM transfers
     WHERE id = $1
       AND sender_id = $2
       AND direction = 'contact_drop'
       AND status = 'pending'
       AND expires_at > NOW()
     LIMIT 1`,
    [id, session.user.id],
  );
  const preCheck = preCheckRes.rows[0];
  if (!preCheck || !preCheck.recipient_id) {
    return jsonNoStore({ error: "Pending contact drop not found or expired." }, 404);
  }

  const verification = await verifyTransferChunksInStorage(
    preCheck.id,
    preCheck.chunk_count,
    Number(preCheck.total_size_bytes),
  );
  if (!verification.ok) {
    if (
      verification.mismatchedChunks.length > 0 ||
      verification.extraChunks.length > 0
    ) {
      await deleteTransferPrefixObjects(preCheck.id).catch(() => undefined);
    }
    return jsonNoStore(
      {
        error: verification.error,
        missing_chunks: verification.missingChunks,
        mismatched_chunks: verification.mismatchedChunks,
      },
      400,
    );
  }

  const ipHash = hashClientIp(request);

  try {
    const completed = await withTransaction(async (client) => {
      const pendingRes = await client.query<PendingContactDropRow>(
        `SELECT id, recipient_id, burn_after_view, chunk_count, total_size_bytes
         FROM transfers
         WHERE id = $1
           AND sender_id = $2
           AND direction = 'contact_drop'
           AND status = 'pending'
           AND expires_at > NOW()
         FOR UPDATE`,
        [id, session.user.id],
      );

      const pendingRow = pendingRes.rows[0];
      if (!pendingRow || !pendingRow.recipient_id) {
        throw new ContactDropNotFoundError();
      }

      const stillAccepted = await hasAcceptedContactPair(
        session.user.id,
        pendingRow.recipient_id,
        client,
      );
      if (!stillAccepted) {
        throw new ContactPairRevokedError();
      }

      let resolvedKeyVersion = recipient_key_version;
      if (resolvedKeyVersion === undefined) {
        const verRes = await client.query<{ version: number }>(
          `SELECT version
           FROM user_keys
           WHERE user_id = $1 AND status = 'active'
           LIMIT 1`,
          [pendingRow.recipient_id],
        );
        resolvedKeyVersion = verRes.rows[0]?.version ?? 1;
      }

      const updatedRes = await client.query<CompletedContactDropRow>(
        `UPDATE transfers
         SET encrypted_metadata = $2,
             ephemeral_public_key = $3,
             wrapped_mtk = $4,
             recipient_key_version = $5,
             encrypted_sender_label = COALESCE($6, encrypted_sender_label),
             status = 'active'
         WHERE id = $1
         RETURNING id, recipient_id, burn_after_view, expires_at`,
        [
          pendingRow.id,
          decodeEncryptedMetadataBase64Url(encrypted_metadata),
          Buffer.from(decodeBase64Url(ephemeral_public_key)),
          Buffer.from(decodeBase64Url(wrapped_mtk)),
          resolvedKeyVersion,
          encryptedSenderLabelBuf,
        ],
      );

      const updatedRow = updatedRes.rows[0];
      if (!updatedRow) {
        throw new ContactDropNotFoundError();
      }

      await persistVerifiedChunks(client, updatedRow.id, verification.chunks);
      await insertAuditEvent(client, {
        transferId: updatedRow.id,
        actorUserId: session.user.id,
        eventType: "created",
        ipHash,
      });
      await enqueueWebhookEvent(client, {
        userId: session.user.id,
        eventType: "transfer.created",
        data: {
          transfer_id: updatedRow.id,
          direction: "contact_drop",
          recipient_id: updatedRow.recipient_id,
          burn_after_view: updatedRow.burn_after_view,
          expires_at: updatedRow.expires_at.toISOString(),
        },
      });

      return updatedRow;
    });

    let notificationSent = false;
    let notificationQueued = false;
    if (notify_recipient_email) {
      const partyRes = await query<NotificationPartyRow>(
        `SELECT
           s.email AS sender_email,
           s.org_name,
           s.brand_accent_hex,
           r.email AS recipient_email
         FROM users s
         JOIN users r ON r.id = $2
         WHERE s.id = $1
         LIMIT 1`,
        [session.user.id, completed.recipient_id],
      );
      const party = partyRes.rows[0];
      if (party) {
        const inboxUrl = `${resolveAppOrigin(request)}/app/contacts`;
        const emailMsg = renderContactDropNotificationEmail({
          to: party.recipient_email,
          inboxUrl,
          senderEmail: party.sender_email,
          orgName: party.org_name,
          brandAccentHex: party.brand_accent_hex,
          expiresAtIso: completed.expires_at.toISOString(),
          burnAfterView: completed.burn_after_view,
        });
        const delivery = await sendEmailWithRetryFallback(emailMsg).catch(
          () => ({ delivered: false, queuedForRetry: false }),
        );
        notificationSent = delivery.delivered;
        notificationQueued = delivery.queuedForRetry;
      }
    }

    return jsonNoStore({
      transfer_uuid: completed.id,
      status: "active",
      expires_at: completed.expires_at.toISOString(),
      notification_sent: notificationSent,
      notification_queued: notificationQueued,
    });
  } catch (error) {
    if (error instanceof ContactDropNotFoundError) {
      return jsonNoStore(
        { error: "Pending contact drop not found or expired." },
        404,
      );
    }
    if (error instanceof ContactPairRevokedError) {
      return jsonNoStore(
        { error: "Contact pairing was revoked before transfer completion." },
        403,
      );
    }
    throw error;
  }
}
