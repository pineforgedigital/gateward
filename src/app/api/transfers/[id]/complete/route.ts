import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import {
  completeTransferSchema,
  decodeEncryptedLabelBase64Url,
  decodeEncryptedMetadataBase64Url,
  transferIdSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface CompleteRow {
  id: string;
  expires_at: Date;
  burn_after_view: boolean;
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

  const parsed = completeTransferSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: "Invalid transfer completion payload.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const encryptedMetadata = decodeEncryptedMetadataBase64Url(
    parsed.data.encrypted_metadata,
  );
  const encryptedSenderLabel = parsed.data.encrypted_sender_label
    ? decodeEncryptedLabelBase64Url(parsed.data.encrypted_sender_label)
    : null;
  const ipHash = hashClientIp(request);

  const completed = await withTransaction(async (client) => {
    const updateResult = await client.query<CompleteRow>(
      `UPDATE transfers
       SET encrypted_metadata = $2,
           encrypted_sender_label = COALESCE($4, encrypted_sender_label),
           status = 'active'
       WHERE id = $1
         AND sender_id = $3
         AND status = 'pending'
         AND expires_at > NOW()
       RETURNING id, expires_at, burn_after_view`,
      [id, encryptedMetadata, session.user.id, encryptedSenderLabel],
    );

    const row = updateResult.rows[0];
    if (!row) {
      return null;
    }

    await insertAuditEvent(client, {
      transferId: row.id,
      actorUserId: session.user.id,
      eventType: "created",
      ipHash,
    });

    return row;
  });

  if (!completed) {
    return unavailableResponse();
  }

  return jsonNoStore({
    transfer_uuid: completed.id,
    status: "active",
    expires_at: completed.expires_at.toISOString(),
    burn_after_view: completed.burn_after_view,
  });
}
