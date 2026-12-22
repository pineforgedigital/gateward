import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import type { ApiKeyScope } from "@/lib/auth/api-keys";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { ROOM_TOKEN_HEADER, verifyRoomSessionToken } from "@/lib/rooms/session-token";
import { UNIFORM_ROOM_UNAVAILABLE_BODY } from "@/lib/rooms/validation";
import { deleteRoomPrefixObjects } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export type RoomPinKeyMode = "legacy_ikm" | "wrapped_ikm" | "gate_only";

export interface ExchangeRoomRow {
  id: string;
  creator_user_id: string;
  organization_id: string | null;
  storage_org_id: string | null;
  status: "active" | "burned" | "expired";
  guest_uploads_paused: boolean;
  encrypted_room_meta: Buffer;
  access_verifier_hash: string;
  pin_required: boolean;
  pin_salt: Buffer | null;
  pin_verifier_hash: string | null;
  pin_key_mode: RoomPinKeyMode;
  wrapped_content_pin_key: Buffer | null;
  token_epoch: number;
  pin_failed_attempts: number;
  max_items: number;
  max_total_bytes: string;
  used_bytes: string;
  expires_at: Date;
  burned_at: Date | null;
  storage_purged_at: Date | null;
  created_at: Date;
}

export interface SerializedRoomItem {
  readonly id: string;
  readonly seq: number;
  readonly author_role: "host" | "guest";
  readonly kind: "note" | "file";
  readonly encrypted_metadata: string;
  readonly encrypted_note: string | null;
  readonly chunk_count: number;
  readonly total_size_bytes: number;
  readonly created_at: string;
}

export async function loadExchangeRoom(
  roomId: string,
): Promise<ExchangeRoomRow | null> {
  const res = await query<ExchangeRoomRow>(
    `SELECT
       id,
       creator_user_id,
       organization_id,
       storage_org_id,
       status,
       guest_uploads_paused,
       encrypted_room_meta,
       access_verifier_hash,
       pin_required,
       pin_salt,
       pin_verifier_hash,
       pin_key_mode,
       wrapped_content_pin_key,
       token_epoch,
       pin_failed_attempts,
       max_items,
       max_total_bytes,
       used_bytes,
       expires_at,
       burned_at,
       storage_purged_at,
       created_at
     FROM exchange_rooms
     WHERE id = $1
     LIMIT 1`,
    [roomId],
  );
  return res.rows[0] ?? null;
}

export async function hasRoomHostAccess(
  room: Pick<ExchangeRoomRow, "id" | "creator_user_id" | "organization_id">,
  userId: string,
): Promise<boolean> {
  if (room.organization_id) {
    const res = await query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM organization_members om
       JOIN room_key_envelopes rke
         ON rke.room_id = $1
        AND rke.recipient_user_id = om.user_id
       WHERE om.organization_id = $2
         AND om.user_id = $3
         AND om.status = 'active'
       LIMIT 1`,
      [room.id, room.organization_id, userId],
    );
    return res.rowCount === 1;
  }

  return room.creator_user_id === userId;
}

export async function isRoomOrgAdminOrCreator(
  room: Pick<ExchangeRoomRow, "creator_user_id" | "organization_id">,
  userId: string,
): Promise<boolean> {
  if (!room.organization_id) {
    return room.creator_user_id === userId;
  }
  const res = await query<{ role: string }>(
    `SELECT role
     FROM organization_members
     WHERE organization_id = $1
       AND user_id = $2
       AND status = 'active'
     LIMIT 1`,
    [room.organization_id, userId],
  );
  const member = res.rows[0];
  if (!member) {
    return false;
  }
  return (
    member.role === "owner" ||
    member.role === "admin" ||
    room.creator_user_id === userId
  );
}

export type AuthorizeRoomActorResult =
  | {
      readonly ok: true;
      readonly role: "host" | "guest";
      readonly userId: string | null;
      readonly room: ExchangeRoomRow;
    }
  | {
      readonly ok: false;
      readonly response: Response;
    };

/**
 * Dual-mode authorization for active room operations: accepts either a valid
 * guest `X-Gateward-Room-Token` OR an authenticated host/active org member holding a key envelope.
 * Always enforces active/unexpired room status and multi-tenant custom-domain isolation.
 */
export async function authorizeRoomActor(
  request: Request,
  roomId: string,
  requiredScope: ApiKeyScope = "transfers:write",
): Promise<AuthorizeRoomActorResult> {
  const room = await loadExchangeRoom(roomId);
  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);

  if (
    !room ||
    room.status !== "active" ||
    room.expires_at.getTime() <= Date.now() ||
    (customOrgId && room.organization_id !== customOrgId)
  ) {
    return {
      ok: false,
      response: jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410),
    };
  }

  const roomToken = request.headers.get(ROOM_TOKEN_HEADER)?.trim();
  if (roomToken) {
    if (
      !verifyRoomSessionToken(roomToken, room.id, {
        expectedEpoch: room.token_epoch,
      })
    ) {
      return {
        ok: false,
        response: jsonNoStore(
          { error: "Invalid or expired room access token." },
          401,
        ),
      };
    }
    return {
      ok: true,
      role: "guest",
      userId: null,
      room,
    };
  }

  const authResult = await resolveAuthContext(request, requiredScope);
  if (!authResult.ok) {
    return { ok: false, response: authResult.response };
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    room.organization_id,
  );
  if (scopeDenied) {
    return { ok: false, response: scopeDenied };
  }
  const allowed = await hasRoomHostAccess(room, authResult.auth.user.id);
  if (!allowed) {
    return {
      ok: false,
      response: jsonNoStore({ error: "Forbidden." }, 403),
    };
  }
  const mfaDenied = await assertOrgMemberMfa(
    authResult.auth.user.id,
    room.organization_id,
  );
  if (mfaDenied) {
    return { ok: false, response: mfaDenied };
  }

  return {
    ok: true,
    role: "host",
    userId: authResult.auth.user.id,
    room,
  };
}

/**
 * Immediately marks a room as burned, deletes S3/BYOS objects under `rooms/${roomId}/`,
 * shreds `encrypted_room_meta`, `room_key_envelopes`, and `room_items` ciphertext in Postgres,
 * logs `room.burned`, and enqueues `room.burned` webhook.
 */
export async function burnAndPurgeRoom(params: {
  roomId: string;
  actorUserId: string | null;
  reason: "manual_burn" | "pin_lockout" | "operator_takedown";
  ipHash: string;
}): Promise<{ burnedAt: string; storagePurgedAt: string | null }> {
  const preRow = await query<{
    id: string;
    creator_user_id: string;
    organization_id: string | null;
    storage_org_id: string | null;
    burned_at: Date | null;
    storage_purged_at: Date | null;
  }>(
    `UPDATE exchange_rooms
     SET status = 'burned',
         burned_at = COALESCE(burned_at, NOW()),
         encrypted_room_meta = $2
     WHERE id = $1
     RETURNING id, creator_user_id, organization_id, storage_org_id, burned_at, storage_purged_at`,
    [params.roomId, Buffer.alloc(0)],
  );

  const row = preRow.rows[0];
  if (!row) {
    throw new Error("Exchange room not found.");
  }

  let storageDeleted = false;
  try {
    await deleteRoomPrefixObjects(row.id, row.storage_org_id);
    storageDeleted = true;
  } catch {
    // Always complete DB key/note shredding even if S3/BYOS is degraded;
    // leaving storage_purged_at NULL ensures the reaper retries object purge.
    storageDeleted = false;
  }

  const finalized = await withTransaction(async (client) => {
    const updated = await client.query<{
      burned_at: Date;
      storage_purged_at: Date | null;
    }>(
      `UPDATE exchange_rooms
       SET storage_purged_at = CASE
             WHEN $3::boolean THEN COALESCE(storage_purged_at, NOW())
             ELSE storage_purged_at
           END,
           encrypted_room_meta = $2
       WHERE id = $1
       RETURNING
         burned_at,
         storage_purged_at`,
      [row.id, Buffer.alloc(0), storageDeleted],
    );

    await client.query(`DELETE FROM room_key_envelopes WHERE room_id = $1`, [
      row.id,
    ]);
    await client.query(
      `DELETE FROM room_item_chunks
       WHERE item_id IN (SELECT id FROM room_items WHERE room_id = $1)`,
      [row.id],
    );
    await client.query(
      `UPDATE room_items
       SET status = 'purged',
           encrypted_metadata = $2,
           encrypted_note = NULL
       WHERE room_id = $1`,
      [row.id, Buffer.alloc(0)],
    );

    if (row.storage_purged_at === null) {
      await insertGovernanceAuditEvent(client, {
        scopeType: row.organization_id ? "org" : "user",
        scopeId: row.organization_id ?? row.creator_user_id,
        actorUserId: params.actorUserId,
        eventType: "room.burned",
        targetId: row.id,
        metadata: { reason: params.reason },
        ipHash: params.ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: row.creator_user_id,
        organizationId: row.organization_id,
        eventType: "room.burned",
        data: {
          room_id: row.id,
          reason: params.reason,
        },
      });
    }

    return updated.rows[0]!;
  });

  return {
    burnedAt: finalized.burned_at.toISOString(),
    storagePurgedAt: finalized.storage_purged_at
      ? finalized.storage_purged_at.toISOString()
      : null,
  };
}
