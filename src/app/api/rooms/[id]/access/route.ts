import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { verifyAuthVerifier } from "@/lib/auth/password";
import { encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { isRequestFromVerifiedOperator } from "@/lib/operator/auth";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  burnAndPurgeRoom,
  hasRoomHostAccess,
  loadExchangeRoom,
} from "@/lib/rooms/auth";
import {
  createRoomSessionToken,
  ROOM_TOKEN_HEADER,
  ROOM_TOKEN_TTL_SECONDS,
  verifyRoomSessionToken,
} from "@/lib/rooms/session-token";
import {
  MAX_ROOM_FAIL_ATTEMPTS,
  roomAccessSchema,
  roomIdSchema,
  UNIFORM_ROOM_UNAVAILABLE_BODY,
} from "@/lib/rooms/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ActiveRoomItemRow {
  id: string;
  seq: string;
  author_role: "host" | "guest";
  kind: "note" | "file";
  encrypted_metadata: Buffer;
  encrypted_note: Buffer | null;
  chunk_count: number;
  total_size_bytes: string;
  created_at: Date;
}

interface HostEnvelopeRow {
  recipient_key_version: number;
  ephemeral_public_key: Buffer;
  wrapped_room_key: Buffer;
}

async function fetchSerializedActiveItems(roomId: string) {
  const res = await query<ActiveRoomItemRow>(
    `SELECT
       ri.id,
       ri.seq::text AS seq,
       ri.author_role,
       ri.kind,
       ri.encrypted_metadata,
       ri.encrypted_note,
       ri.chunk_count,
       ri.total_size_bytes,
       ri.created_at
     FROM room_items ri
     WHERE ri.room_id = $1
       AND ri.status = 'active'
     ORDER BY ri.seq ASC`,
    [roomId],
  );
  return res.rows.map((row) => ({
    id: row.id,
    seq: Number(row.seq),
    author_role: row.author_role,
    kind: row.kind,
    encrypted_metadata: encodeBase64Url(new Uint8Array(row.encrypted_metadata)),
    encrypted_note: row.encrypted_note
      ? encodeBase64Url(new Uint8Array(row.encrypted_note))
      : null,
    chunk_count: row.chunk_count,
    total_size_bytes: Number(row.total_size_bytes),
    created_at: row.created_at.toISOString(),
  }));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  if (!roomIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  // Host fast-path when caller presents a valid authenticated session or API key with room access.
  const hasBearer = request.headers.has("authorization");
  const hasCookie = request.headers.get("cookie")?.includes("gw_session=");
  if (hasBearer || hasCookie) {
    const authRes = await resolveAuthContext(request, "transfers:read");
    if (authRes.ok) {
      const room = await loadExchangeRoom(id);
      const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
      if (
        !room ||
        room.status !== "active" ||
        room.expires_at.getTime() <= Date.now() ||
        (customOrgId && room.organization_id !== customOrgId)
      ) {
        return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
      }
      const scopeDenied = assertApiKeyOrgAccess(
        authRes.auth,
        room.organization_id,
      );
      if (scopeDenied) return scopeDenied;

      const isHost = await hasRoomHostAccess(room, authRes.auth.user.id);
      if (isHost) {
        const mfaDenied = await assertOrgMemberMfa(
          authRes.auth.user.id,
          room.organization_id,
        );
        if (mfaDenied) return mfaDenied;
        const [envRes, items] = await Promise.all([
          query<HostEnvelopeRow>(
            `SELECT recipient_key_version, ephemeral_public_key, wrapped_room_key
             FROM room_key_envelopes
             WHERE room_id = $1
               AND recipient_user_id = $2
             LIMIT 1`,
            [room.id, authRes.auth.user.id],
          ),
          fetchSerializedActiveItems(room.id),
        ]);
        const envRow = envRes.rows[0];
        return jsonNoStore({
          role: "host",
          room: {
            id: room.id,
            organization_id: room.organization_id,
            guest_uploads_paused: room.guest_uploads_paused,
            encrypted_room_meta: encodeBase64Url(
              new Uint8Array(room.encrypted_room_meta),
            ),
            pin_required: room.pin_required,
            pin_key_mode: room.pin_key_mode,
            max_items: room.max_items,
            max_total_bytes: Number(room.max_total_bytes),
            used_bytes: Number(room.used_bytes),
            expires_at: room.expires_at.toISOString(),
          },
          key_envelope: envRow
            ? {
                recipient_key_version: envRow.recipient_key_version,
                ephemeral_public_key: encodeBase64Url(
                  new Uint8Array(envRow.ephemeral_public_key),
                ),
                wrapped_room_key: encodeBase64Url(
                  new Uint8Array(envRow.wrapped_room_key),
                ),
              }
            : null,
          items,
        });
      }
    }
  }

  // Unauthenticated Guest Access Path: rate-limited + Web Crypto PoW + Knowledge-of-Key (+ optional PIN)
  const guestIpHash = hashClientIp(request);
  const isVerifiedOperator = await isRequestFromVerifiedOperator(request);
  const opActor = isVerifiedOperator ? { isVerifiedOperator: true } : undefined;
  const guestThrottleHit = await checkActiveSentinelContainment({
    targetType: "ip_hash",
    targetId: guestIpHash,
    actions: ["guest_access_throttle"],
    actor: opActor,
  });
  if (guestThrottleHit) {
    return sentinelContainmentResponse(guestThrottleHit);
  }
  const roomResourceHit = await checkActiveSentinelContainment({
    targetType: "resource",
    targetId: id,
    actions: ["upload_cooldown", "guest_access_throttle"],
    actor: opActor,
  });
  if (roomResourceHit) {
    return sentinelContainmentResponse(roomResourceHit);
  }

  const ipLimited = await enforceIpRateLimit(request, RATE_LIMITS.roomAccess);
  if (ipLimited) return ipLimited;

  const powBlocked = await enforcePow(request, "room_access");
  if (powBlocked) return powBlocked;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = roomAccessSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid room access payload.",
      },
      400,
    );
  }

  const room = await loadExchangeRoom(id);
  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  if (
    !room ||
    room.status !== "active" ||
    room.expires_at.getTime() <= Date.now() ||
    (customOrgId && room.organization_id !== customOrgId)
  ) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  if (!parsed.data.access_verifier) {
    void emitSentinelSignal({
      signalType: "transfer.pin_failed",
      severity: "low",
      routeKey: "POST /api/rooms/[id]/access",
      statusCode: 401,
      ruleKey: "transfer.pin_otp_probe",
      actor: opActor,
      ipHash: guestIpHash,
      targetType: "ip_hash",
      targetId: guestIpHash,
      metadata: { attempt_kind: "room_verifier" },
    }).catch(() => undefined);
    return jsonNoStore({ error: "INVALID_ROOM_KEY" }, 401);
  }
  const keyOk = await verifyAuthVerifier(
    room.access_verifier_hash,
    parsed.data.access_verifier,
  );
  if (!keyOk) {
    void emitSentinelSignal({
      signalType: "transfer.pin_failed",
      severity: "low",
      routeKey: "POST /api/rooms/[id]/access",
      statusCode: 401,
      ruleKey: "transfer.pin_otp_probe",
      actor: opActor,
      ipHash: guestIpHash,
      targetType: "ip_hash",
      targetId: guestIpHash,
      metadata: { attempt_kind: "room_verifier" },
    }).catch(() => undefined);
    return jsonNoStore({ error: "INVALID_ROOM_KEY" }, 401);
  }

  if (room.pin_required) {
    if (!parsed.data.pin_auth_verifier) {
      return jsonNoStore({ error: "PIN_REQUIRED" }, 401);
    }
    const pinOk =
      Boolean(room.pin_verifier_hash) &&
      (await verifyAuthVerifier(
        room.pin_verifier_hash!,
        parsed.data.pin_auth_verifier,
      ));

    if (!pinOk) {
      const outcome = await withTransaction(async (client) => {
        const lockedRes = await client.query<{
          status: string;
          pin_failed_attempts: number;
          expires_at: Date;
        }>(
          `SELECT status, pin_failed_attempts, expires_at
           FROM exchange_rooms
           WHERE id = $1
           FOR UPDATE`,
          [room.id],
        );
        const locked = lockedRes.rows[0];
        if (
          !locked ||
          locked.status !== "active" ||
          locked.expires_at.getTime() <= Date.now()
        ) {
          return { kind: "gone" as const };
        }
        const nextAttempts = locked.pin_failed_attempts + 1;
        if (nextAttempts >= MAX_ROOM_FAIL_ATTEMPTS) {
          await client.query(
            `UPDATE exchange_rooms
             SET pin_failed_attempts = $2,
                 status = 'burned',
                 burned_at = COALESCE(burned_at, NOW()),
                 encrypted_room_meta = $3
             WHERE id = $1`,
            [room.id, nextAttempts, Buffer.alloc(0)],
          );
          return { kind: "lockout" as const };
        }
        await client.query(
          `UPDATE exchange_rooms
           SET pin_failed_attempts = $2
           WHERE id = $1`,
          [room.id, nextAttempts],
        );
        return {
          kind: "retry" as const,
          attemptsRemaining: MAX_ROOM_FAIL_ATTEMPTS - nextAttempts,
        };
      });

      if (outcome.kind === "gone") {
        return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
      }
      if (outcome.kind === "lockout") {
        void emitSentinelSignal({
          signalType: "transfer.pin_failed",
          severity: "medium",
          routeKey: "POST /api/rooms/[id]/access",
          statusCode: 410,
          ruleKey: "transfer.pin_otp_probe",
          actor: opActor,
          ipHash: guestIpHash,
          targetType: "ip_hash",
          targetId: guestIpHash,
          metadata: { attempt_kind: "room_pin_lockout" },
        }).catch(() => undefined);
        await burnAndPurgeRoom({
          roomId: room.id,
          actorUserId: null,
          reason: "pin_lockout",
          ipHash: guestIpHash,
        });
        return jsonNoStore(
          {
            ...UNIFORM_ROOM_UNAVAILABLE_BODY,
            code: "ROOM_PIN_LOCKED",
          },
          410,
        );
      }

      void emitSentinelSignal({
        signalType: "transfer.pin_failed",
        severity: "low",
        routeKey: "POST /api/rooms/[id]/access",
        statusCode: 401,
        ruleKey: "transfer.pin_otp_probe",
        actor: opActor,
        ipHash: guestIpHash,
        targetType: "ip_hash",
        targetId: guestIpHash,
        metadata: { attempt_kind: "room_pin" },
      }).catch(() => undefined);
      return jsonNoStore(
        {
          error: "INVALID_PIN",
          attempts_remaining: outcome.attemptsRemaining,
        },
        401,
      );
    }
  }

  const [roomToken, items] = await Promise.all([
    Promise.resolve(
      createRoomSessionToken(room.id, { tokenEpoch: room.token_epoch }),
    ),
    fetchSerializedActiveItems(room.id),
  ]);

  return jsonNoStore({
    role: "guest",
    room_token: roomToken,
    expires_in_seconds: ROOM_TOKEN_TTL_SECONDS,
    room: {
      id: room.id,
      organization_id: room.organization_id,
      guest_uploads_paused: room.guest_uploads_paused,
      encrypted_room_meta: encodeBase64Url(
        new Uint8Array(room.encrypted_room_meta),
      ),
      pin_required: room.pin_required,
      pin_key_mode: room.pin_key_mode,
      wrapped_content_pin_key: room.wrapped_content_pin_key
        ? encodeBase64Url(new Uint8Array(room.wrapped_content_pin_key))
        : null,
      max_items: room.max_items,
      max_total_bytes: Number(room.max_total_bytes),
      used_bytes: Number(room.used_bytes),
      expires_at: room.expires_at.toISOString(),
    },
    items,
  });
}

/**
 * Refreshes active room items and upload-pause state for an already-unlocked
 * guest holding a valid epoch-matched `X-Gateward-Room-Token`.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.roomInfo);
  if (limited) return limited;

  const { id } = await context.params;
  if (!roomIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const token = request.headers.get(ROOM_TOKEN_HEADER)?.trim() ?? "";
  if (!token) {
    return jsonNoStore({ error: "Room session required." }, 401);
  }

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const room = await loadExchangeRoom(id);
  if (
    !room ||
    room.status !== "active" ||
    room.expires_at.getTime() <= Date.now() ||
    (customOrgId && room.organization_id !== customOrgId)
  ) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const valid = verifyRoomSessionToken(token, room.id, {
    expectedEpoch: room.token_epoch,
  });
  if (!valid) {
    return jsonNoStore(
      {
        error: "Room session expired or access PIN changed.",
        code: "ROOM_TOKEN_INVALID",
      },
      401,
    );
  }

  const items = await fetchSerializedActiveItems(room.id);
  return jsonNoStore({
    guest_uploads_paused: room.guest_uploads_paused,
    expires_at: room.expires_at.toISOString(),
    items,
  });
}
