import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  burnAndPurgeRoom,
  isRoomOrgAdminOrCreator,
  loadExchangeRoom,
} from "@/lib/rooms/auth";
import { roomIdSchema } from "@/lib/rooms/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const userId = authResult.auth.user.id;

  const { id } = await context.params;
  if (!roomIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid room identifier." }, 400);
  }

  const room = await loadExchangeRoom(id);
  if (!room) {
    return jsonNoStore({ error: "Exchange room not found." }, 404);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    room.organization_id,
  );
  if (scopeDenied) return scopeDenied;

  const canBurn = await isRoomOrgAdminOrCreator(room, userId);
  if (!canBurn) {
    return jsonNoStore(
      { error: "Only the room creator or organization admin can burn this room." },
      403,
    );
  }
  const mfaDenied = await assertOrgMemberMfa(userId, room.organization_id);
  if (mfaDenied) return mfaDenied;

  if (room.status === "burned" && room.storage_purged_at !== null) {
    return jsonNoStore({
      room_id: room.id,
      status: "burned",
      purged: true,
      burned_at: room.burned_at ? room.burned_at.toISOString() : null,
      storage_purged_at: room.storage_purged_at.toISOString(),
    });
  }

  if (room.status === "expired") {
    return jsonNoStore(
      { error: "Exchange room has already expired and cannot be manually burned." },
      409,
    );
  }

  const result = await burnAndPurgeRoom({
    roomId: room.id,
    actorUserId: userId,
    reason: "manual_burn",
    ipHash: hashClientIp(request),
  });

  return jsonNoStore({
    room_id: room.id,
    status: "burned",
    purged: result.storagePurgedAt !== null,
    burned_at: result.burnedAt,
    storage_purged_at: result.storagePurgedAt,
  });
}
