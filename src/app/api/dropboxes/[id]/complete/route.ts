import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import {
  dropboxCompleteSchema,
  UNIFORM_DROPBOX_UNAVAILABLE_BODY,
} from "@/lib/dropboxes/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  decodeEncryptedMetadataBase64Url,
  transferIdSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

class DropboxUnavailableError extends Error {}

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
    encrypted_metadata,
  } = parsed.data;

  const ipHash = hashClientIp(request);

  try {
    const completed = await withTransaction(async (client) => {
      const dropboxUpdate = await client.query<{ id: string }>(
        `UPDATE dropboxes
         SET submission_count = submission_count + 1
         WHERE id = $1
           AND status = 'active'
           AND expires_at > NOW()
           AND submission_count < max_submissions
         RETURNING id`,
        [dropboxId],
      );

      if (dropboxUpdate.rowCount !== 1) {
        throw new DropboxUnavailableError();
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

      await client.query(
        `INSERT INTO audit_events (transfer_id, actor_user_id, event_type, ip_hash)
         VALUES ($1, NULL, 'created', $2)`,
        [row.id, ipHash],
      );

      return row;
    });

    return jsonNoStore({
      transfer_uuid: completed.id,
      status: "active",
      expires_at: completed.expires_at.toISOString(),
    });
  } catch (error) {
    if (error instanceof DropboxUnavailableError) {
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }
    throw error;
  }
}
