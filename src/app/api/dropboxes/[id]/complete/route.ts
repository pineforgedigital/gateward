import {
  decodeBase64Url,
  WRAPPED_MTK_BYTES,
  WRAPPED_QUORUM_SHARE_BYTES,
} from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertAuditEvent } from "@/lib/db/audit";
import {
  type ChecklistSlotStatus,
  dropboxCompleteSchema,
  UNIFORM_DROPBOX_UNAVAILABLE_BODY,
} from "@/lib/dropboxes/validation";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { dispatchDropboxSubmissionNotification } from "@/lib/email/notifications";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { deleteTransferPrefixObjects } from "@/lib/storage/s3";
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

class SlotAlreadyApprovedError extends Error {}

class EnvelopeValidationError extends Error {}

interface CompletedTransferRow {
  id: string;
  expires_at: Date;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.dropboxComplete,
  );
  if (limited) return limited;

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
    recipient_key_version,
    recipient_envelopes,
    encrypted_metadata,
  } = parsed.data;

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const pendingLookup = await query<{
    chunk_count: number;
    total_size_bytes: string;
    storage_org_id: string | null;
    organization_id: string | null;
    checklist_slot_id: string | null;
  }>(
    `SELECT t.chunk_count, t.total_size_bytes, t.storage_org_id, d.organization_id, t.checklist_slot_id
     FROM transfers t
     JOIN dropboxes d ON d.id = t.dropbox_id
     WHERE t.id = $1
       AND t.dropbox_id = $2
       AND t.direction = 'inbound_dropbox'
       AND t.status = 'pending'
       AND t.expires_at > NOW()
       AND d.status = 'active'
       AND d.expires_at > NOW()
       AND (
         d.submission_count < d.max_submissions
         OR (
           t.checklist_slot_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM dropbox_checklist_slots s
             WHERE s.id = t.checklist_slot_id
               AND s.dropbox_id = d.id
               AND s.status = 'replacement_requested'
           )
         )
       )
     LIMIT 1`,
    [transfer_uuid, dropboxId],
  );
  const pendingTransfer = pendingLookup.rows[0];
  if (
    !pendingTransfer ||
    (customOrgId && pendingTransfer.organization_id !== customOrgId)
  ) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const verification = await verifyTransferChunksInStorage(
    transfer_uuid,
    pendingTransfer.chunk_count,
    Number(pendingTransfer.total_size_bytes),
    pendingTransfer.storage_org_id,
  );
  if (!verification.ok) {
    if (
      verification.mismatchedChunks.length > 0 ||
      verification.extraChunks.length > 0
    ) {
      await deleteTransferPrefixObjects(
        transfer_uuid,
        pendingTransfer.storage_org_id,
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

  const ipHash = hashClientIp(request);

  try {
    const completed = await withTransaction(async (client) => {
      // Lock parent dropbox row BEFORE child checklist slot row (matching /init lock order)
      // to prevent AB-BA deadlocks under concurrent submissions.
      const dropboxLockRes = await client.query<{
        id: string;
        owner_id: string;
        organization_id: string | null;
        quorum_threshold: number | null;
        submission_count: number;
        max_submissions: number;
      }>(
        `SELECT id, owner_id, organization_id, quorum_threshold, submission_count, max_submissions
         FROM dropboxes
         WHERE id = $1
           AND status = 'active'
           AND expires_at > NOW()
         FOR UPDATE`,
        [dropboxId],
      );

      const boxRow = dropboxLockRes.rows[0];
      if (!boxRow) {
        throw new DropboxUnavailableError();
      }

      let lockedSlotStatus: ChecklistSlotStatus | null = null;
      if (pendingTransfer.checklist_slot_id) {
        const slotLock = await client.query<{
          id: string;
          status: ChecklistSlotStatus;
        }>(
          `SELECT id, status
           FROM dropbox_checklist_slots
           WHERE id = $1
             AND dropbox_id = $2
           FOR UPDATE`,
          [pendingTransfer.checklist_slot_id, dropboxId],
        );
        const slotRow = slotLock.rows[0];
        if (!slotRow) {
          throw new DropboxUnavailableError();
        }
        if (slotRow.status === "approved") {
          throw new SlotAlreadyApprovedError(
            "This document slot has already been approved.",
          );
        }
        lockedSlotStatus = slotRow.status;
      }

      const isReplacementUpload = lockedSlotStatus === "replacement_requested";
      if (!isReplacementUpload) {
        if (boxRow.submission_count >= boxRow.max_submissions) {
          throw new DropboxUnavailableError();
        }
        await client.query(
          `UPDATE dropboxes
           SET submission_count = submission_count + 1
           WHERE id = $1`,
          [dropboxId],
        );
      }

      if (boxRow.organization_id) {
        if (!recipient_envelopes || recipient_envelopes.length === 0) {
          throw new EnvelopeValidationError(
            "Team dropbox submissions require per-member recipient_envelopes.",
          );
        }

        const activeMembersRes = await client.query<{
          user_id: string;
          key_version: number;
        }>(
          `SELECT
             om.user_id,
             COALESCE(
               (
                 SELECT uk.version
                 FROM user_keys uk
                 WHERE uk.user_id = om.user_id AND uk.status = 'active'
                 LIMIT 1
               ),
               1
             )::int AS key_version
           FROM organization_members om
           WHERE om.organization_id = $1
             AND om.status = 'active'`,
          [boxRow.organization_id],
        );
        const activeUserVersions = new Map<string, number>();
        for (const r of activeMembersRes.rows) {
          activeUserVersions.set(r.user_id, r.key_version);
        }
        if (activeUserVersions.size === 0) {
          throw new DropboxUnavailableError();
        }

        const isQuorum =
          boxRow.quorum_threshold !== null && boxRow.quorum_threshold >= 2;
        if (
          isQuorum &&
          recipient_envelopes.length < boxRow.quorum_threshold!
        ) {
          throw new EnvelopeValidationError(
            `Quorum dropbox requires at least ${boxRow.quorum_threshold} member key envelopes.`,
          );
        }

        const seenShareIndexes = new Set<number>();
        for (const env of recipient_envelopes) {
          if (!activeUserVersions.has(env.user_id)) {
            throw new EnvelopeValidationError(
              `Recipient ${env.user_id} is not an active member of this organization.`,
            );
          }
          const wrappedByteLen = decodeBase64Url(env.wrapped_mtk).byteLength;
          if (isQuorum) {
            if (wrappedByteLen !== WRAPPED_QUORUM_SHARE_BYTES) {
              throw new EnvelopeValidationError(
                `Quorum dropbox envelopes require ${WRAPPED_QUORUM_SHARE_BYTES}-byte wrapped shares.`,
              );
            }
            if (
              env.share_index === undefined ||
              env.share_index < 1 ||
              env.share_index > recipient_envelopes.length
            ) {
              throw new EnvelopeValidationError(
                "Each quorum envelope requires a unique 1-based share_index within 1..envelope_count.",
              );
            }
            if (seenShareIndexes.has(env.share_index)) {
              throw new EnvelopeValidationError(
                `Duplicate share_index in quorum envelopes: ${env.share_index}`,
              );
            }
            seenShareIndexes.add(env.share_index);
          } else {
            if (wrappedByteLen !== WRAPPED_MTK_BYTES) {
              throw new EnvelopeValidationError(
                `Standard team dropbox envelopes require ${WRAPPED_MTK_BYTES}-byte wrapped MTKs.`,
              );
            }
            if (env.share_index !== undefined) {
              throw new EnvelopeValidationError(
                "share_index is only permitted on quorum dropboxes.",
              );
            }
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
          const fallbackVersion = activeUserVersions.get(env.user_id) ?? 1;
          await client.query(
            `INSERT INTO transfer_key_envelopes (
               transfer_id,
               user_id,
               ephemeral_public_key,
               wrapped_mtk,
               share_index,
               recipient_key_version
             )
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              row.id,
              env.user_id,
              Buffer.from(decodeBase64Url(env.ephemeral_public_key)),
              Buffer.from(decodeBase64Url(env.wrapped_mtk)),
              env.share_index ?? null,
              env.recipient_key_version ?? fallbackVersion,
            ],
          );
        }

        await persistVerifiedChunks(client, row.id, verification.chunks);
        if (pendingTransfer.checklist_slot_id) {
          await client.query(
            `UPDATE dropbox_checklist_slots
             SET status = 'submitted',
                 latest_transfer_id = $2,
                 review_note = NULL,
                 reviewed_by_user_id = NULL,
                 reviewed_at = NULL,
                 updated_at = NOW()
             WHERE id = $1
               AND dropbox_id = $3`,
            [pendingTransfer.checklist_slot_id, row.id, dropboxId],
          );
        }

        const checklistRemainingRes = await client.query<{
          remaining_required: number;
        }>(
          `SELECT COUNT(*)::int AS remaining_required
           FROM dropbox_checklist_slots
           WHERE dropbox_id = $1
             AND required = TRUE
             AND status IN ('pending', 'replacement_requested')`,
          [dropboxId],
        );
        if ((checklistRemainingRes.rows[0]?.remaining_required ?? 0) === 0) {
          await client.query(
            `UPDATE dropbox_reminder_schedules
             SET status = 'suppressed'
             WHERE dropbox_id = $1
               AND status = 'pending'`,
            [dropboxId],
          );
          await client.query(
            `UPDATE dropboxes
             SET reminder_email = NULL,
                 reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
             WHERE id = $1
               AND reminder_email IS NOT NULL`,
            [dropboxId],
          );
        }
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

      if (decodeBase64Url(wrapped_mtk).byteLength !== WRAPPED_MTK_BYTES) {
        throw new EnvelopeValidationError(
          `Personal dropbox submissions require ${WRAPPED_MTK_BYTES}-byte wrapped_mtk.`,
        );
      }

      let resolvedOwnerVersion = recipient_key_version;
      if (resolvedOwnerVersion === undefined) {
        const ownerVerRes = await client.query<{ version: number }>(
          `SELECT version
           FROM user_keys
           WHERE user_id = $1 AND status = 'active'
           LIMIT 1`,
          [boxRow.owner_id],
        );
        resolvedOwnerVersion = ownerVerRes.rows[0]?.version ?? 1;
      }

      const transferUpdate = await client.query<CompletedTransferRow>(
        `UPDATE transfers
         SET encrypted_metadata = $2,
             ephemeral_public_key = $3,
             wrapped_mtk = $4,
             recipient_key_version = $5,
             status = 'active'
         WHERE id = $1
           AND dropbox_id = $6
           AND direction = 'inbound_dropbox'
           AND status = 'pending'
           AND expires_at > NOW()
         RETURNING id, expires_at`,
        [
          transfer_uuid,
          decodeEncryptedMetadataBase64Url(encrypted_metadata),
          Buffer.from(decodeBase64Url(ephemeral_public_key)),
          Buffer.from(decodeBase64Url(wrapped_mtk)),
          resolvedOwnerVersion,
          dropboxId,
        ],
      );

      const row = transferUpdate.rows[0];
      if (!row) {
        throw new DropboxUnavailableError();
      }

      await persistVerifiedChunks(client, row.id, verification.chunks);
      if (pendingTransfer.checklist_slot_id) {
        await client.query(
          `UPDATE dropbox_checklist_slots
           SET status = 'submitted',
               latest_transfer_id = $2,
               review_note = NULL,
               reviewed_by_user_id = NULL,
               reviewed_at = NULL,
               updated_at = NOW()
           WHERE id = $1
             AND dropbox_id = $3`,
          [pendingTransfer.checklist_slot_id, row.id, dropboxId],
        );
      }

      const checklistRemainingRes = await client.query<{
        remaining_required: number;
      }>(
        `SELECT COUNT(*)::int AS remaining_required
         FROM dropbox_checklist_slots
         WHERE dropbox_id = $1
           AND required = TRUE
           AND status IN ('pending', 'replacement_requested')`,
        [dropboxId],
      );
      if ((checklistRemainingRes.rows[0]?.remaining_required ?? 0) === 0) {
        await client.query(
          `UPDATE dropbox_reminder_schedules
           SET status = 'suppressed'
           WHERE dropbox_id = $1
             AND status = 'pending'`,
          [dropboxId],
        );
        await client.query(
          `UPDATE dropboxes
           SET reminder_email = NULL,
               reminder_scrubbed_at = COALESCE(reminder_scrubbed_at, NOW())
           WHERE id = $1
             AND reminder_email IS NOT NULL`,
          [dropboxId],
        );
      }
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

    dispatchDropboxSubmissionNotification({
      request,
      dropboxId,
    });

    return jsonNoStore({
      transfer_uuid: completed.id,
      status: "active",
      expires_at: completed.expires_at.toISOString(),
    });
  } catch (error) {
    if (error instanceof SlotAlreadyApprovedError) {
      return jsonNoStore(
        { error: error.message, code: "SLOT_ALREADY_APPROVED" },
        409,
      );
    }
    if (error instanceof EnvelopeValidationError) {
      return jsonNoStore({ error: error.message }, 400);
    }
    if (error instanceof DropboxUnavailableError) {
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }
    throw error;
  }
}
