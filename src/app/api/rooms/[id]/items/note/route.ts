import { decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { dispatchRoomItemNotification } from "@/lib/email/notifications";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import { isIpHashBlocked } from "@/lib/operator/blocklist";
import { authorizeRoomActor } from "@/lib/rooms/auth";
import {
  createRoomNoteSchema,
  roomIdSchema,
  UNIFORM_ROOM_UNAVAILABLE_BODY,
} from "@/lib/rooms/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class RoomQuotaError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const ipLimited = await enforceIpRateLimit(request, RATE_LIMITS.roomWrite);
  if (ipLimited) return ipLimited;

  const { id: roomId } = await context.params;
  if (!roomIdSchema.safeParse(roomId).success) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const actor = await authorizeRoomActor(request, roomId, "transfers:write");
  if (!actor.ok) {
    return actor.response;
  }

  const clientIpHash = hashClientIp(request);

  if (actor.role === "guest") {
    if (await isIpHashBlocked(clientIpHash)) {
      return jsonNoStore(
        {
          error: "Access from this network has been restricted.",
          code: "IP_BLOCKED",
        },
        403,
      );
    }

    const { effective: settings, operator } =
      await getEffectiveSystemSettingsForRequest(request);
    if (!operator.isVerifiedOperator) {
      const ipHit = await checkActiveSentinelContainment({
        targetType: "ip_hash",
        targetId: clientIpHash,
        actions: ["upload_cooldown", "guest_access_throttle"],
      });
      if (ipHit) {
        return sentinelContainmentResponse(ipHit);
      }
      const resourceHit = await checkActiveSentinelContainment({
        targetType: "resource",
        targetId: roomId,
        actions: ["upload_cooldown", "guest_access_throttle"],
      });
      if (resourceHit) {
        return sentinelContainmentResponse(resourceHit);
      }
    }
    if (settings.guestUploadsPaused) {
      return jsonNoStore(
        {
          error:
            "Guest uploads are temporarily paused. Please try again later.",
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

  const parsed = createRoomNoteSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid encrypted note payload." },
      400,
    );
  }

  const { item_id, encrypted_metadata, encrypted_note } = parsed.data;
  const metaBuf = Buffer.from(decodeBase64Url(encrypted_metadata));
  const noteBuf = Buffer.from(decodeBase64Url(encrypted_note));
  const noteSizeBytes = noteBuf.byteLength;

  try {
    const created = await withTransaction(async (client) => {
      const lockRes = await client.query<{
        id: string;
        creator_user_id: string;
        organization_id: string | null;
        status: string;
        guest_uploads_paused: boolean;
        max_items: number;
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
           max_items,
           max_total_bytes,
           used_bytes,
           expires_at
         FROM exchange_rooms
         WHERE id = $1
         FOR UPDATE`,
        [roomId],
      );
      const lockedRoom = lockRes.rows[0];
      if (
        !lockedRoom ||
        lockedRoom.status !== "active" ||
        lockedRoom.expires_at.getTime() <= Date.now()
      ) {
        throw new RoomQuotaError(410, UNIFORM_ROOM_UNAVAILABLE_BODY.error);
      }
      if (actor.role === "guest" && lockedRoom.guest_uploads_paused) {
        throw new RoomQuotaError(
          423,
          "New guest messages are temporarily paused by the room host.",
        );
      }

      const itemCountRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM room_items
         WHERE room_id = $1
           AND status IN ('pending', 'active')`,
        [roomId],
      );
      if ((itemCountRes.rows[0]?.count ?? 0) >= lockedRoom.max_items) {
        throw new RoomQuotaError(
          409,
          `This exchange room has reached its maximum of ${lockedRoom.max_items} items.`,
        );
      }

      const pendingBytesRes = await client.query<{ pending_bytes: string }>(
        `SELECT COALESCE(SUM(total_size_bytes), 0)::bigint AS pending_bytes
         FROM room_items
         WHERE room_id = $1
           AND status = 'pending'`,
        [roomId],
      );
      const pendingBytes = Number(pendingBytesRes.rows[0]?.pending_bytes ?? 0);

      const nextUsed = Number(lockedRoom.used_bytes) + pendingBytes + noteSizeBytes;
      if (nextUsed > Number(lockedRoom.max_total_bytes)) {
        throw new RoomQuotaError(
          413,
          "This room does not have enough remaining byte quota for this note.",
        );
      }

      const inserted = await client.query<{
        id: string;
        seq: string;
        created_at: Date;
      }>(
        `INSERT INTO room_items (
           id,
           room_id,
           author_role,
           author_user_id,
           kind,
           status,
           encrypted_metadata,
           encrypted_note,
           chunk_count,
           total_size_bytes
         )
         VALUES ($1, $2, $3, $4, 'note', 'active', $5, $6, 0, $7)
         RETURNING id, seq::text AS seq, created_at`,
        [
          item_id,
          roomId,
          actor.role,
          actor.userId,
          metaBuf,
          noteBuf,
          noteSizeBytes,
        ],
      );
      const row = inserted.rows[0]!;

      await client.query(
        `UPDATE exchange_rooms
         SET used_bytes = used_bytes + $2
         WHERE id = $1`,
        [roomId, noteSizeBytes],
      );

      await enqueueWebhookEvent(client, {
        userId: lockedRoom.creator_user_id,
        organizationId: lockedRoom.organization_id,
        eventType: "room.item_added",
        data: {
          room_id: roomId,
          item_id: row.id,
          kind: "note",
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
      creatorUserId: created.creatorUserId,
      organizationId: created.organizationId,
      excludeUserId: actor.userId,
      itemKind: "note",
    });

    void emitSentinelSignal({
      signalType: "transfer.created",
      severity: "info",
      routeKey: "POST /api/rooms/[id]/items/note",
      statusCode: 201,
      ruleKey: "transfer.velocity_spike",
      ipHash: clientIpHash,
      orgId: created.organizationId,
      byteCount: noteSizeBytes,
      targetType: actor.role === "guest" ? "ip_hash" : "user",
      targetId:
        actor.role === "guest" ? clientIpHash : (actor.userId ?? undefined),
      actor: actor.userId ? { userId: actor.userId } : undefined,
      metadata: {
        kind: "note",
        author_role: actor.role,
      },
    }).catch(() => undefined);

    return jsonNoStore(
      {
        item: {
          id: created.row.id,
          seq: Number(created.row.seq),
          author_role: actor.role,
          kind: "note",
          encrypted_metadata,
          encrypted_note,
          chunk_count: 0,
          total_size_bytes: noteSizeBytes,
          created_at: created.row.created_at.toISOString(),
        },
      },
      201,
    );
  } catch (err) {
    if (err instanceof RoomQuotaError) {
      if (err.status === 413 || err.status === 409) {
        void emitSentinelSignal({
          signalType: "quota.exceeded",
          severity: "low",
          routeKey: "POST /api/rooms/[id]/items/note",
          statusCode: err.status,
          ruleKey: "quota.storage_burst",
          ipHash: clientIpHash,
          targetType: actor.role === "guest" ? "ip_hash" : "user",
          targetId:
            actor.role === "guest" ? clientIpHash : (actor.userId ?? undefined),
          actor: actor.userId ? { userId: actor.userId } : undefined,
        }).catch(() => undefined);
      }
      return jsonNoStore({ error: err.message }, err.status);
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "23505"
    ) {
      return jsonNoStore({ error: "Duplicate item identifier." }, 409);
    }
    throw err;
  }
}
