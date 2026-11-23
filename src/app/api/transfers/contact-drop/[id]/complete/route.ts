import { getCurrentSession } from "@/lib/auth/session";
import { hasAcceptedContactPair } from "@/lib/contacts/queries";
import { contactDropCompleteSchema } from "@/lib/contacts/validation";
import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  decodeEncryptedMetadataBase64Url,
  transferIdSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

class ContactDropNotFoundError extends Error {}
class ContactPairRevokedError extends Error {}

interface PendingContactDropRow {
  id: string;
  recipient_id: string | null;
}

interface CompletedContactDropRow {
  id: string;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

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

  const { ephemeral_public_key, wrapped_mtk, encrypted_metadata } = parsed.data;
  const ipHash = hashClientIp(request);

  try {
    const completed = await withTransaction(async (client) => {
      const pendingRes = await client.query<PendingContactDropRow>(
        `SELECT id, recipient_id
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

      const updatedRes = await client.query<CompletedContactDropRow>(
        `UPDATE transfers
         SET encrypted_metadata = $2,
             ephemeral_public_key = $3,
             wrapped_mtk = $4,
             status = 'active'
         WHERE id = $1
         RETURNING id, expires_at`,
        [
          pendingRow.id,
          decodeEncryptedMetadataBase64Url(encrypted_metadata),
          Buffer.from(decodeBase64Url(ephemeral_public_key)),
          Buffer.from(decodeBase64Url(wrapped_mtk)),
        ],
      );

      const updatedRow = updatedRes.rows[0];
      if (!updatedRow) {
        throw new ContactDropNotFoundError();
      }

      await client.query(
        `INSERT INTO audit_events (transfer_id, actor_user_id, event_type, ip_hash)
         VALUES ($1, $2, 'created', $3)`,
        [updatedRow.id, session.user.id, ipHash],
      );

      return updatedRow;
    });

    return jsonNoStore({
      transfer_uuid: completed.id,
      status: "active",
      expires_at: completed.expires_at.toISOString(),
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
