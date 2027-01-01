import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query } from "@/lib/db";
import { signRoomReceipt } from "@/lib/receipts/ed25519";
import { ROOM_RECEIPT_VERSION } from "@/lib/receipts/verify";
import {
  isRoomOrgAdminOrCreator,
  loadExchangeRoom,
} from "@/lib/rooms/auth";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { roomIdSchema } from "@/lib/rooms/validation";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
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

  let authorized = await isRoomOrgAdminOrCreator(room, userId);
  if (!authorized && room.organization_id) {
    const memberCheck = await query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [room.organization_id, userId],
    );
    authorized = memberCheck.rowCount === 1;
  }
  if (!authorized) {
    return jsonNoStore({ error: "Exchange room not found." }, 404);
  }
  if (room.organization_id) {
    const mfaDenied = await assertOrgMemberMfa(userId, room.organization_id);
    if (mfaDenied) return mfaDenied;
  }

  const [countsRes, auditRes] = await Promise.all([
    query<{
      item_count: number;
      remaining_chunks: number;
      remaining_envelopes: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM room_items WHERE room_id = $1) AS item_count,
         (
           SELECT COUNT(*)::int
           FROM room_item_chunks ric
           JOIN room_items ri ON ri.id = ric.item_id
           WHERE ri.room_id = $1
         ) AS remaining_chunks,
         (SELECT COUNT(*)::int FROM room_key_envelopes WHERE room_id = $1) AS remaining_envelopes`,
      [room.id],
    ),
    query<{ event_hash: string }>(
      `SELECT event_hash
       FROM governance_audit_events
       WHERE target_id = $1
         AND event_type IN ('room.created', 'room.burned')
       ORDER BY seq ASC`,
      [room.id],
    ),
  ]);

  const counts = countsRes.rows[0];
  const liveStatus: "active" | "expired" | "burned" =
    room.status === "burned"
      ? "burned"
      : room.status === "expired" || room.expires_at.getTime() <= Date.now()
        ? "expired"
        : "active";

  const signed = await signRoomReceipt({
    version: ROOM_RECEIPT_VERSION,
    room_id: room.id,
    status: liveStatus,
    created_at: room.created_at.toISOString(),
    burned_at: room.burned_at ? room.burned_at.toISOString() : null,
    storage_purged_at: room.storage_purged_at
      ? room.storage_purged_at.toISOString()
      : null,
    item_count: counts?.item_count ?? 0,
    chunks_purged:
      room.storage_purged_at !== null && (counts?.remaining_chunks ?? 0) === 0,
    envelopes_purged: (counts?.remaining_envelopes ?? 0) === 0,
    audit_event_hashes: auditRes.rows.map((r) => r.event_hash),
    issued_at: new Date().toISOString(),
  });

  return jsonNoStore(signed);
}
