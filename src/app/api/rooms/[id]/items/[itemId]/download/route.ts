import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { authorizeRoomActor } from "@/lib/rooms/auth";
import {
  roomIdSchema,
  roomItemIdSchema,
  UNIFORM_ROOM_UNAVAILABLE_BODY,
} from "@/lib/rooms/validation";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { createRoomItemPresignedGetUrls } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; itemId: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.roomItemDownload,
  );
  if (limited) return limited;

  const { id: roomId, itemId } = await context.params;
  if (
    !roomIdSchema.safeParse(roomId).success ||
    !roomItemIdSchema.safeParse(itemId).success
  ) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const actor = await authorizeRoomActor(request, roomId, "transfers:read");
  if (!actor.ok) {
    return actor.response;
  }

  const itemRes = await query<{
    id: string;
    kind: string;
    status: string;
    encrypted_metadata: Buffer;
    chunk_count: number;
    total_size_bytes: string;
  }>(
    `SELECT
       id,
       kind,
       status,
       encrypted_metadata,
       chunk_count,
       total_size_bytes
     FROM room_items
     WHERE id = $1
       AND room_id = $2
       AND kind = 'file'
       AND status = 'active'
     LIMIT 1`,
    [itemId, roomId],
  );
  const item = itemRes.rows[0];
  if (!item) {
    return jsonNoStore({ error: "Room file item not found." }, 404);
  }

  const downloadUrls = await createRoomItemPresignedGetUrls(
    roomId,
    item.id,
    item.chunk_count,
    actor.room.storage_org_id,
  );

  return jsonNoStore({
    item_id: item.id,
    chunk_count: item.chunk_count,
    total_size_bytes: Number(item.total_size_bytes),
    encrypted_metadata: encodeBase64Url(new Uint8Array(item.encrypted_metadata)),
    download_urls: downloadUrls,
  });
}
