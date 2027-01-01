import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { dispatchRoomItemNotification } from "@/lib/email/notifications";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { getSystemSettings } from "@/lib/operator/settings";
import { authorizeRoomActor } from "@/lib/rooms/auth";
import {
  completeRoomFileItemSchema,
  roomIdSchema,
  roomItemIdSchema,
  UNIFORM_ROOM_UNAVAILABLE_BODY,
} from "@/lib/rooms/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { deleteRoomItemPrefixObjects } from "@/lib/storage/s3";
import {
  persistVerifiedRoomItemChunks,
  verifyRoomItemChunksInStorage,
} from "@/lib/storage/verify-chunks";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class CompleteItemError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; itemId: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.roomItemComplete,
  );
  if (limited) return limited;

  const { id: roomId, itemId } = await context.params;
  if (
    !roomIdSchema.safeParse(roomId).success ||
    !roomItemIdSchema.safeParse(itemId).success
  ) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const actor = await authorizeRoomActor(request, roomId, "transfers:write");
  if (!actor.ok) {
    return actor.response;
  }

  if (actor.role === "guest") {
    const guestIpHash = hashClientIp(request);
    if (await isIpHashBlocked(guestIpHash)) {
      return jsonNoStore(
        { error: "Access denied from this network address." },
        403,
      );
    }
    const sysSettings = await getSystemSettings();
    if (sysSettings.guestUploadsPaused) {
      return jsonNoStore(
        {
          error: "Guest uploads are temporarily paused for maintenance.",
          code: "GUEST_UPLOADS_PAUSED",
        },
        503,
      );
    }
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = completeRoomFileItemSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid room item completion payload.",
      },
      400,
    );
  }

  const pendingRes = await query<{
    id: string;
    author_role: "host" | "guest";
    author_user_id: string | null;
    kind: string;
    status: string;
    chunk_count: number;
    total_size_bytes: string;
  }>(
    `SELECT
       id,
       author_role,
       author_user_id,
       kind,
       status,
       chunk_count,
       total_size_bytes
     FROM room_items
     WHERE id = $1
       AND room_id = $2
     LIMIT 1`,
    [itemId, roomId],
  );
  const pending = pendingRes.rows[0];
  if (
    !pending ||
    pending.kind !== "file" ||
    pending.status !== "pending" ||
    pending.author_role !== actor.role ||
    (actor.role === "host" && pending.author_user_id !== actor.userId)
  ) {
    return jsonNoStore(
      { error: "Pending file item not found or cannot be finalized by this actor." },
      404,
    );
  }

  const totalSizeBytes = Number(pending.total_size_bytes);
  const verification = await verifyRoomItemChunksInStorage(
    roomId,
    itemId,
    pending.chunk_count,
    totalSizeBytes,
    actor.room.storage_org_id,
  );
  if (!verification.ok) {
    if (
      verification.mismatchedChunks.length > 0 ||
      verification.extraChunks.length > 0
    ) {
      await deleteRoomItemPrefixObjects(
        roomId,
        itemId,
        actor.room.storage_org_id,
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

  const metaBuf = Buffer.from(decodeBase64Url(parsed.data.encrypted_metadata));

  try {
    const completed = await withTransaction(async (client) => {
      const lockRoomRes = await client.query<{
        id: string;
        creator_user_id: string;
        organization_id: string | null;
        status: string;
        guest_uploads_paused: boolean;
        max_total_bytes: string;
        used_bytes: string;
        expires_at: Date;
      }>(
        `SELECT
           id,
           creator_user_id,
           organization_id,
           status,
           guest_uploads_paused,
           max_total_bytes,
           used_bytes,
           expires_at
         FROM exchange_rooms
         WHERE id = $1
         FOR UPDATE`,
        [roomId],
      );
      const lockedRoom = lockRoomRes.rows[0];
      if (
        !lockedRoom ||
        lockedRoom.status !== "active" ||
        lockedRoom.expires_at.getTime() <= Date.now()
      ) {
        throw new CompleteItemError(410, UNIFORM_ROOM_UNAVAILABLE_BODY.error);
      }
      if (actor.role === "guest" && lockedRoom.guest_uploads_paused) {
        throw new CompleteItemError(
          423,
          "Guest uploads are currently paused for this room.",
        );
      }

      if (
        Number(lockedRoom.used_bytes) + totalSizeBytes >
        Number(lockedRoom.max_total_bytes)
      ) {
        throw new CompleteItemError(
          413,
          "File exceeds the remaining storage quota for this exchange room.",
        );
      }

      const itemUpdate = await client.query<{
        id: string;
        seq: string;
        created_at: Date;
      }>(
        `UPDATE room_items
         SET status = 'active',
             encrypted_metadata = $3
         WHERE id = $1
           AND room_id = $2
           AND status = 'pending'
           AND author_role = $4
         RETURNING id, seq::text AS seq, created_at`,
        [itemId, roomId, metaBuf, actor.role],
      );
      const row = itemUpdate.rows[0];
      if (!row) {
        throw new CompleteItemError(409, "Room file item was already finalized or purged.");
      }

      await persistVerifiedRoomItemChunks(client, itemId, verification.chunks);
      await client.query(
        `UPDATE exchange_rooms
         SET used_bytes = used_bytes + $2
         WHERE id = $1`,
        [roomId, totalSizeBytes],
      );

      await enqueueWebhookEvent(client, {
        userId: lockedRoom.creator_user_id,
        organizationId: lockedRoom.organization_id,
        eventType: "room.item_added",
        data: {
          room_id: roomId,
          item_id: row.id,
          kind: "file",
          author_role: actor.role,
        },
      });

      return {
        row,
        creatorUserId: lockedRoom.creator_user_id,
        organizationId: lockedRoom.organization_id,
      };
    });

    dispatchRoomItemNotification({
      request,
      roomId,
      creatorUserId: completed.creatorUserId,
      organizationId: completed.organizationId,
      excludeUserId: actor.userId,
      itemKind: "file",
    });

    return jsonNoStore({
      item: {
        id: completed.row.id,
        seq: Number(completed.row.seq),
        author_role: actor.role,
        kind: "file",
        encrypted_metadata: parsed.data.encrypted_metadata,
        encrypted_note: null,
        chunk_count: pending.chunk_count,
        total_size_bytes: totalSizeBytes,
        created_at: completed.row.created_at.toISOString(),
      },
    });
  } catch (err) {
    if (err instanceof CompleteItemError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
