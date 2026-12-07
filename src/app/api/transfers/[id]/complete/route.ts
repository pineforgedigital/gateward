import {
  assertTransferApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import {
  enqueueExpiryReminderJob,
  type ReminderOffsetHours,
} from "@/lib/reminders";
import { hashClientIp } from "@/lib/security/ip-hash";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
import {
  persistVerifiedChunks,
  verifyTransferChunksInStorage,
} from "@/lib/storage/verify-chunks";
import { jsonNoStore, unavailableResponse } from "@/lib/transfers/responses";
import {
  completeTransferSchema,
  decodeEncryptedLabelBase64Url,
  decodeEncryptedMetadataBase64Url,
  transferIdSchema,
} from "@/lib/transfers/validation";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

interface PendingCompleteLookupRow {
  id: string;
  direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
  resolved_org_id: string | null;
  chunk_count: number;
  total_size_bytes: string;
  storage_org_id: string | null;
}

interface CompleteRow {
  id: string;
  expires_at: Date;
  burn_after_view: boolean;
  reminder_email: string | null;
  reminder_offset_hours: number | null;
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

  const pendingRes = await query<PendingCompleteLookupRow>(
    `SELECT
       t.id,
       t.direction,
       COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id, t.storage_org_id) AS resolved_org_id,
       t.chunk_count,
       t.total_size_bytes,
       t.storage_org_id
     FROM transfers t
     LEFT JOIN dropboxes d ON d.id = t.dropbox_id
     LEFT JOIN matters m ON m.id = t.matter_id
     LEFT JOIN dispatch_batches b ON b.id = t.batch_id
     WHERE t.id = $1
       AND t.sender_id = $2
       AND t.status = 'pending'
       AND t.expires_at > NOW()
     LIMIT 1`,
    [id, session.user.id],
  );
  const pending = pendingRes.rows[0];
  if (!pending) {
    return unavailableResponse();
  }
  const scopeDenied = assertTransferApiKeyOrgAccess(session, {
    direction: pending.direction,
    resolvedOrgId: pending.resolved_org_id,
  });
  if (scopeDenied) return scopeDenied;

  const verification = await verifyTransferChunksInStorage(
    pending.id,
    pending.chunk_count,
    Number(pending.total_size_bytes),
    pending.storage_org_id,
  );
  if (!verification.ok) {
    if (
      verification.mismatchedChunks.length > 0 ||
      verification.extraChunks.length > 0
    ) {
      await deleteTransferPrefixObjects(
        pending.id,
        pending.storage_org_id,
      ).catch(() => undefined);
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
       RETURNING id, expires_at, burn_after_view, reminder_email, reminder_offset_hours`,
      [id, encryptedMetadata, session.user.id, encryptedSenderLabel],
    );

    const row = updateResult.rows[0];
    if (!row) {
      return null;
    }

    await persistVerifiedChunks(client, row.id, verification.chunks);
    await insertAuditEvent(client, {
      transferId: row.id,
      actorUserId: session.user.id,
      eventType: "created",
      ipHash,
    });
    await enqueueWebhookEvent(client, {
      userId: session.user.id,
      organizationId: pending.resolved_org_id,
      eventType: "transfer.created",
      data: {
        transfer_id: row.id,
        direction: "outbound_link",
        burn_after_view: row.burn_after_view,
        expires_at: row.expires_at.toISOString(),
      },
    });

    return row;
  });

  if (!completed) {
    return unavailableResponse();
  }

  if (
    completed.reminder_email &&
    (completed.reminder_offset_hours === 6 ||
      completed.reminder_offset_hours === 24)
  ) {
    await enqueueExpiryReminderJob({
      targetKind: "transfer",
      targetId: completed.id,
      expiresAt: completed.expires_at,
      offsetHours: completed.reminder_offset_hours as ReminderOffsetHours,
    }).catch(() => undefined);
  }

  return jsonNoStore({
    transfer_uuid: completed.id,
    status: "active",
    expires_at: completed.expires_at.toISOString(),
    burn_after_view: completed.burn_after_view,
  });
}
