import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import {
  dropboxCompleteSchema,
  UNIFORM_DROPBOX_UNAVAILABLE_BODY,
} from "@/lib/dropboxes/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  persistVerifiedChunks,
  verifyTransferChunksInStorage,
} from "@/lib/storage/verify-chunks";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  decodeEncryptedMetadataBase64Url,
  transferIdSchema,
} from "@/lib/transfers/validation";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class DropboxUnavailableError extends Error {}

class EnvelopeValidationError extends Error {}

interface CompletedTransferRow {
  id: string;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: dropboxId } = await context.params;
  if (!transferIdSchema.safeParse(dropboxId).success) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = dropboxCompleteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid inbound upload completion payload.",
      },
      400,
    );
  }

  const {
    transfer_uuid,
    ephemeral_public_key,
    wrapped_mtk,
    recipient_envelopes,
    encrypted_metadata,
  } = parsed.data;

  const pendingLookup = await query<{
    chunk_count: number;
    total_size_bytes: string;
  }>(
    `SELECT t.chunk_count, t.total_size_bytes
     FROM transfers t
     JOIN dropboxes d ON d.id = t.dropbox_id
     WHERE t.id = $1
       AND t.dropbox_id = $2
       AND t.direction = 'inbound_dropbox'
       AND t.status = 'pending'
       AND t.expires_at > NOW()
       AND d.status = 'active'
       AND d.expires_at > NOW()
       AND d.submission_count < d.max_submissions
     LIMIT 1`,
    [transfer_uuid, dropboxId],
  );
  const pendingTransfer = pendingLookup.rows[0];
  if (!pendingTransfer) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const verification = await verifyTransferChunksInStorage(
    transfer_uuid,
    pendingTransfer.chunk_count,
    Number(pendingTransfer.total_size_bytes),
  );
  if (!verification.ok) {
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
      const dropboxUpdate = await client.query<{
        id: string;
        owner_id: string;
        organization_id: string | null;
      }>(
        `UPDATE dropboxes
         SET submission_count = submission_count + 1
         WHERE id = $1
           AND status = 'active'
           AND expires_at > NOW()
           AND submission_count < max_submissions
         RETURNING id, owner_id, organization_id`,
        [dropboxId],
      );

      const boxRow = dropboxUpdate.rows[0];
      if (!boxRow) {
        throw new DropboxUnavailableError();
      }

      if (boxRow.organization_id) {
        if (!recipient_envelopes || recipient_envelopes.length === 0) {
          throw new EnvelopeValidationError(
            "Team dropbox submissions require per-member recipient_envelopes.",
          );
        }

        const activeMembersRes = await client.query<{ user_id: string }>(
          `SELECT user_id
           FROM organization_members
           WHERE organization_id = $1
             AND status = 'active'`,
          [boxRow.organization_id],
        );
        const activeUserIds = new Set(
          activeMembersRes.rows.map((r) => r.user_id),
        );
        if (activeUserIds.size === 0) {
          throw new DropboxUnavailableError();
        }

        for (const env of recipient_envelopes) {
          if (!activeUserIds.has(env.user_id)) {
            throw new EnvelopeValidationError(
              `Recipient ${env.user_id} is not an active member of this organization.`,
            );
          }
        }

        const transferUpdate = await client.query<CompletedTransferRow>(
          `UPDATE transfers
           SET encrypted_metadata = $2,
               ephemeral_public_key = NULL,
               wrapped_mtk = NULL,
               status = 'active'
           WHERE id = $1
             AND dropbox_id = $3
             AND direction = 'inbound_dropbox'
             AND status = 'pending'
             AND expires_at > NOW()
           RETURNING id, expires_at`,
          [
            transfer_uuid,
            decodeEncryptedMetadataBase64Url(encrypted_metadata),
            dropboxId,
          ],
        );

        const row = transferUpdate.rows[0];
        if (!row) {
          throw new DropboxUnavailableError();
        }

        for (const env of recipient_envelopes) {
          await client.query(
            `INSERT INTO transfer_key_envelopes (
               transfer_id,
               user_id,
               ephemeral_public_key,
               wrapped_mtk
             )
             VALUES ($1, $2, $3, $4)`,
            [
              row.id,
              env.user_id,
              Buffer.from(decodeBase64Url(env.ephemeral_public_key)),
              Buffer.from(decodeBase64Url(env.wrapped_mtk)),
            ],
          );
        }

        await persistVerifiedChunks(client, row.id, verification.chunks);
        await insertAuditEvent(client, {
          transferId: row.id,
          eventType: "created",
          ipHash,
        });
        await enqueueWebhookEvent(client, {
          organizationId: boxRow.organization_id,
          eventType: "dropbox.submission_received",
          data: {
            dropbox_id: dropboxId,
            transfer_id: row.id,
            organization_id: boxRow.organization_id,
          },
        });

        return row;
      }

      if (!ephemeral_public_key || !wrapped_mtk) {
        throw new EnvelopeValidationError(
          "Personal dropbox submissions require ephemeral_public_key and wrapped_mtk.",
        );
      }

      const transferUpdate = await client.query<CompletedTransferRow>(
        `UPDATE transfers
         SET encrypted_metadata = $2,
             ephemeral_public_key = $3,
             wrapped_mtk = $4,
             status = 'active'
         WHERE id = $1
           AND dropbox_id = $5
           AND direction = 'inbound_dropbox'
           AND status = 'pending'
           AND expires_at > NOW()
         RETURNING id, expires_at`,
        [
          transfer_uuid,
          decodeEncryptedMetadataBase64Url(encrypted_metadata),
          Buffer.from(decodeBase64Url(ephemeral_public_key)),
          Buffer.from(decodeBase64Url(wrapped_mtk)),
          dropboxId,
        ],
      );

      const row = transferUpdate.rows[0];
      if (!row) {
        throw new DropboxUnavailableError();
      }

      await persistVerifiedChunks(client, row.id, verification.chunks);
      await insertAuditEvent(client, {
        transferId: row.id,
        eventType: "created",
        ipHash,
      });
      await enqueueWebhookEvent(client, {
        userId: boxRow.owner_id,
        eventType: "dropbox.submission_received",
        data: {
          dropbox_id: dropboxId,
          transfer_id: row.id,
          organization_id: null,
        },
      });

      return row;
    });

    return jsonNoStore({
      transfer_uuid: completed.id,
      status: "active",
      expires_at: completed.expires_at.toISOString(),
    });
  } catch (error) {
    if (error instanceof EnvelopeValidationError) {
      return jsonNoStore({ error: error.message }, 400);
    }
    if (error instanceof DropboxUnavailableError) {
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }
    throw error;
  }
}
