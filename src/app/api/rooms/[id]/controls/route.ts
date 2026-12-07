import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { hashAuthVerifier } from "@/lib/auth/password";
import { decodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { isRoomOrgAdminOrCreator, loadExchangeRoom } from "@/lib/rooms/auth";
import {
  roomIdSchema,
  UNIFORM_ROOM_UNAVAILABLE_BODY,
  updateRoomControlsSchema,
} from "@/lib/rooms/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;

  const limited = await enforceUserRateLimit(
    auth.user.id,
    RATE_LIMITS.roomControlUpdate,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!roomIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid room identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateRoomControlsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid room control parameters.",
      },
      400,
    );
  }

  const room = await loadExchangeRoom(id);
  if (
    !room ||
    room.status !== "active" ||
    room.expires_at.getTime() <= Date.now()
  ) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const scopeDenied = assertApiKeyOrgAccess(auth, room.organization_id);
  if (scopeDenied) return scopeDenied;

  const allowed = await isRoomOrgAdminOrCreator(room, auth.user.id);
  if (!allowed) {
    return jsonNoStore({ error: "Forbidden." }, 403);
  }

  const mfaDenied = await assertOrgMemberMfa(auth.user.id, room.organization_id);
  if (mfaDenied) return mfaDenied;

  const rotatePin = parsed.data.rotate_pin;
  let pinVerifierHash: string | null = null;
  let accessVerifierHash: string | null = null;
  let pinSaltBuf: Buffer | null = null;
  let wrappedPinBuf: Buffer | null = null;

  if (rotatePin) {
    [pinVerifierHash, accessVerifierHash] = await Promise.all([
      hashAuthVerifier(rotatePin.pin_auth_verifier),
      hashAuthVerifier(rotatePin.access_verifier),
    ]);
    pinSaltBuf = Buffer.from(decodeBase64Url(rotatePin.pin_salt));
    wrappedPinBuf = rotatePin.wrapped_content_pin_key
      ? Buffer.from(decodeBase64Url(rotatePin.wrapped_content_pin_key))
      : null;
  }

  const ipHash = hashClientIp(request);

  const updated = await withTransaction(async (client) => {
    const sets: string[] = [];
    const values: unknown[] = [room.id];

    if (parsed.data.guest_uploads_paused !== undefined) {
      values.push(parsed.data.guest_uploads_paused);
      sets.push(`guest_uploads_paused = $${values.length}`);
    }

    if (rotatePin) {
      values.push(pinSaltBuf);
      sets.push(`pin_salt = $${values.length}`);
      values.push(pinVerifierHash);
      sets.push(`pin_verifier_hash = $${values.length}`);
      values.push(accessVerifierHash);
      sets.push(`access_verifier_hash = $${values.length}`);
      values.push(rotatePin.pin_key_mode);
      sets.push(`pin_key_mode = $${values.length}`);
      values.push(wrappedPinBuf);
      sets.push(`wrapped_content_pin_key = $${values.length}`);
      sets.push(`pin_required = TRUE`);
      sets.push(`pin_failed_attempts = 0`);
      sets.push(`token_epoch = token_epoch + 1`);
    }

    const res = await client.query<{
      guest_uploads_paused: boolean;
      pin_required: boolean;
      pin_key_mode: string;
      token_epoch: number;
    }>(
      `UPDATE exchange_rooms
       SET ${sets.join(", ")}
       WHERE id = $1
         AND status = 'active'
         AND expires_at > NOW()
       RETURNING
         guest_uploads_paused,
         pin_required,
         pin_key_mode,
         token_epoch`,
      values,
    );
    const saved = res.rows[0];
    if (!saved) {
      return null;
    }

    const scopeType = room.organization_id ? "org" : "user";
    const scopeId = room.organization_id ?? auth.user.id;

    if (parsed.data.guest_uploads_paused !== undefined) {
      await insertGovernanceAuditEvent(client, {
        scopeType,
        scopeId,
        actorUserId: auth.user.id,
        eventType: parsed.data.guest_uploads_paused
          ? "room.uploads_paused"
          : "room.uploads_resumed",
        targetId: room.id,
        metadata: {
          guest_uploads_paused: parsed.data.guest_uploads_paused,
        },
        ipHash,
      });
    }

    if (rotatePin) {
      await insertGovernanceAuditEvent(client, {
        scopeType,
        scopeId,
        actorUserId: auth.user.id,
        eventType: "room.pin_rotated",
        targetId: room.id,
        metadata: {
          pin_key_mode: saved.pin_key_mode,
          token_epoch: saved.token_epoch,
        },
        ipHash,
      });
    }

    return saved;
  });

  if (!updated) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  return jsonNoStore({
    ok: true,
    room_id: room.id,
    guest_uploads_paused: updated.guest_uploads_paused,
    pin_required: updated.pin_required,
    pin_key_mode: updated.pin_key_mode,
    token_epoch: updated.token_epoch,
  });
}

// Unused import suppression check: query is intentionally omitted above; withTransaction handles locking cleanly.
void query;
