import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  decodeEncryptedLabelBase64Url,
  transferIdSchema,
  updateTransferLabelSchema,
} from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.labelUpdate,
  );
  if (limited) return limited;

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

  const parsed = updateTransferLabelSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid transfer label payload.",
      },
      400,
    );
  }

  const labelBuffer = parsed.data.encrypted_sender_label
    ? decodeEncryptedLabelBase64Url(parsed.data.encrypted_sender_label)
    : null;

  const updated = await query<{ id: string }>(
    `UPDATE transfers t
     SET encrypted_sender_label = $2
     WHERE t.id = $1
       AND (
         t.sender_id = $3
         OR (
           t.sender_id IS NULL
           AND t.recipient_id = $3
           AND (
             COALESCE(
               t.organization_id,
               (SELECT d.organization_id FROM dropboxes d WHERE d.id = t.dropbox_id LIMIT 1)
             ) IS NULL
             OR EXISTS (
               SELECT 1
               FROM organization_members om
               WHERE om.organization_id = COALESCE(
                 t.organization_id,
                 (SELECT d.organization_id FROM dropboxes d WHERE d.id = t.dropbox_id LIMIT 1)
               )
                 AND om.user_id = $3
                 AND om.status = 'active'
             )
           )
         )
       )
     RETURNING t.id`,
    [id, labelBuffer, session.user.id],
  );

  if (updated.rowCount !== 1) {
    return jsonNoStore({ error: "Transfer not found." }, 404);
  }

  return jsonNoStore({
    transfer_uuid: id,
    has_label: labelBuffer !== null,
    encrypted_sender_label: labelBuffer
      ? encodeBase64Url(new Uint8Array(labelBuffer))
      : null,
  });
}
