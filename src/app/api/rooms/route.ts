import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
  resolveScopedTargetOrgId,
} from "@/lib/auth/context";
import { hashAuthVerifier } from "@/lib/auth/password";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  checkRoomCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { getPlanLimits, normalizePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import {
  evaluateRoomAgainstPolicy,
  loadEffectiveTransferPolicyForUser,
  policyViolationResponse,
} from "@/lib/orgs/policies";
import { validateMatterAttachment } from "@/lib/matters/server";
import {
  createRoomSchema,
  DEFAULT_ROOM_MAX_ITEMS,
} from "@/lib/rooms/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { classifyAccountMaturityBand } from "@/lib/sentinel/baselines";
import {
  checkActiveSentinelContainment,
  emitSentinelSignal,
  sentinelContainmentResponse,
} from "@/lib/sentinel/runtime";
import { getEnabledByosOrgId } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

interface RoomListRow {
  id: string;
  creator_user_id: string;
  organization_id: string | null;
  matter_id: string | null;
  organization_name: string | null;
  status: "active" | "burned" | "expired";
  guest_uploads_paused: boolean;
  encrypted_room_meta: Buffer;
  pin_required: boolean;
  pin_salt: Buffer | null;
  max_items: number;
  max_total_bytes: string;
  used_bytes: string;
  item_count: number;
  expires_at: Date;
  burned_at: Date | null;
  storage_purged_at: Date | null;
  created_at: Date;
  env_recipient_key_version: number | null;
  env_ephemeral_public_key: Buffer | null;
  env_wrapped_room_key: Buffer | null;
}

class CreateRoomError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;
  const userId = auth.user.id;

  const res = await query<RoomListRow>(
    `SELECT
       er.id,
       er.creator_user_id,
       er.organization_id,
       er.matter_id,
       o.name AS organization_name,
       er.status,
       er.guest_uploads_paused,
       er.encrypted_room_meta,
       er.pin_required,
       er.pin_salt,
       er.max_items,
       er.max_total_bytes,
       er.used_bytes,
       (
         SELECT COUNT(*)::int
         FROM room_items ri
         WHERE ri.room_id = er.id
           AND ri.status = 'active'
       ) AS item_count,
       er.expires_at,
       er.burned_at,
       er.storage_purged_at,
       er.created_at,
       rke.recipient_key_version AS env_recipient_key_version,
       rke.ephemeral_public_key AS env_ephemeral_public_key,
       rke.wrapped_room_key AS env_wrapped_room_key
     FROM exchange_rooms er
     LEFT JOIN organizations o ON o.id = er.organization_id
     LEFT JOIN room_key_envelopes rke
       ON rke.room_id = er.id
      AND rke.recipient_user_id = $1
     WHERE (
         (er.organization_id IS NULL AND er.creator_user_id = $1)
         OR (
           er.organization_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = er.organization_id
               AND om.user_id = $1
               AND om.status = 'active'
           )
         )
       )
       AND ($2::uuid IS NULL OR er.organization_id = $2)
     ORDER BY er.created_at DESC
     LIMIT 100`,
    [userId, auth.apiKeyOrganizationId],
  );

  const nowMs = Date.now();
  const rooms = res.rows.map((row) => {
    const liveStatus =
      row.status === "burned"
        ? "burned"
        : row.status === "expired" || row.expires_at.getTime() <= nowMs
          ? "expired"
          : "active";

    return {
      id: row.id,
      creator_user_id: row.creator_user_id,
      organization_id: row.organization_id,
      matter_id: row.matter_id,
      organization_name: row.organization_name,
      status: row.status,
      live_status: liveStatus,
      guest_uploads_paused: row.guest_uploads_paused,
      encrypted_room_meta:
        row.encrypted_room_meta.byteLength > 0
          ? encodeBase64Url(new Uint8Array(row.encrypted_room_meta))
          : null,
      pin_required: row.pin_required,
      pin_salt: row.pin_salt
        ? encodeBase64Url(new Uint8Array(row.pin_salt))
        : null,
      max_items: row.max_items,
      max_total_bytes: Number(row.max_total_bytes),
      used_bytes: Number(row.used_bytes),
      item_count: row.item_count,
      expires_at: row.expires_at.toISOString(),
      burned_at: row.burned_at ? row.burned_at.toISOString() : null,
      storage_purged_at: row.storage_purged_at
        ? row.storage_purged_at.toISOString()
        : null,
      created_at: row.created_at.toISOString(),
      key_envelope:
        row.env_ephemeral_public_key && row.env_wrapped_room_key
          ? {
              recipient_key_version: row.env_recipient_key_version ?? 1,
              ephemeral_public_key: encodeBase64Url(
                new Uint8Array(row.env_ephemeral_public_key),
              ),
              wrapped_room_key: encodeBase64Url(
                new Uint8Array(row.env_wrapped_room_key),
              ),
            }
          : null,
    };
  });

  return jsonNoStore({ rooms });
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const writesPaused = await enforceWorkspaceWritesOpen(request);
  if (writesPaused) {
    return writesPaused;
  }
  const auth = authResult.auth;
  const userId = auth.user.id;
  const clientIpHash = hashClientIp(request);
  const actorCtx = {
    userId,
    email: auth.user.email,
    emailVerifiedAt: auth.user.emailVerifiedAt,
  };
  const containmentHit = await checkActiveSentinelContainment({
    targetType: "user",
    targetId: userId,
    actions: ["link_creation_pause"],
    actor: actorCtx,
  });
  if (containmentHit) {
    return sentinelContainmentResponse(containmentHit);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createRoomSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid exchange room creation parameters.",
      },
      400,
    );
  }

  const {
    room_id,
    organization_id: requestedOrgId,
    matter_id = null,
    encrypted_room_meta,
    access_verifier,
    ttl_seconds,
    max_items,
    max_total_bytes,
    pin_salt,
    pin_auth_verifier,
    recipient_envelopes,
  } = parsed.data;
  const organization_id = resolveScopedTargetOrgId(auth, requestedOrgId);
  const scopeDenied = assertApiKeyOrgAccess(auth, organization_id);
  if (scopeDenied) return scopeDenied;
  const mfaDenied = await assertOrgMemberMfa(userId, organization_id);
  if (mfaDenied) return mfaDenied;

  const planTier = normalizePlanTier(auth.user.planTier);
  const limits = getPlanLimits(planTier);
  const resolvedMaxTotalBytes = max_total_bytes ?? limits.maxTransferSizeBytes;
  const resolvedMaxItems =
    max_items ?? Math.min(DEFAULT_ROOM_MAX_ITEMS, limits.maxRoomItems);

  const activeCountRes = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM exchange_rooms
     WHERE creator_user_id = $1
       AND status = 'active'
       AND expires_at > NOW()`,
    [userId],
  );
  const currentActiveRooms = activeCountRes.rows[0]?.count ?? 0;

  const entitlementViolation = checkRoomCreateEntitlement(planTier, {
    maxTotalBytes: resolvedMaxTotalBytes,
    ttlSeconds: ttl_seconds,
    maxItems: resolvedMaxItems,
    currentActiveRooms,
  });
  if (entitlementViolation) {
    void emitSentinelSignal({
      signalType: "quota.exceeded",
      severity: "low",
      routeKey: "POST /api/rooms",
      statusCode: 403,
      ruleKey: "quota.storage_burst",
      actor: actorCtx,
      orgId: organization_id,
      ipHash: clientIpHash,
      targetType: "user",
      targetId: userId,
      byteCount: resolvedMaxTotalBytes,
      planTier,
      maturityBand: classifyAccountMaturityBand(
        new Date(auth.user.createdAt),
      ),
      metadata: { reason: entitlementViolation.code },
    }).catch(() => undefined);
    return planUpgradeRequiredResponse(entitlementViolation);
  }

  const hasPin = Boolean(pin_salt && pin_auth_verifier);
  const effectivePolicy = await loadEffectiveTransferPolicyForUser(
    userId,
    organization_id,
  );
  const policyCheck = evaluateRoomAgainstPolicy(effectivePolicy, {
    hasPin,
    ttlSeconds: ttl_seconds,
  });
  if (!policyCheck.ok) {
    return policyViolationResponse(policyCheck.violation);
  }

  let resolvedMatterId: string | null = null;
  if (matter_id) {
    const matterCheck = await validateMatterAttachment({
      matterId: matter_id,
      userId,
      targetOrgId: organization_id,
    });
    if (!matterCheck.ok) {
      return jsonNoStore({ error: matterCheck.error }, matterCheck.status);
    }
    resolvedMatterId = matterCheck.matter.id;
  }

  const [accessVerifierHash, pinVerifierHash] = await Promise.all([
    hashAuthVerifier(access_verifier),
    pin_auth_verifier ? hashAuthVerifier(pin_auth_verifier) : Promise.resolve(null),
  ]);

  const storageOrgId = await getEnabledByosOrgId(organization_id);
  const ipHash = hashClientIp(request);

  try {
    const created = await withTransaction(async (client) => {
      const allowedUsers = new Map<string, number>();

      if (organization_id) {
        const memRes = await client.query<{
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
          [organization_id],
        );
        for (const r of memRes.rows) {
          allowedUsers.set(r.user_id, r.key_version);
        }
        if (!allowedUsers.has(userId)) {
          throw new CreateRoomError(
            403,
            "You must be an active member of this organization to create a team room.",
          );
        }
      } else {
        const selfVerRes = await client.query<{ version: number }>(
          `SELECT COALESCE(MAX(version), 1)::int AS version
           FROM user_keys
           WHERE user_id = $1 AND status = 'active'`,
          [userId],
        );
        allowedUsers.set(userId, selfVerRes.rows[0]?.version ?? 1);
      }

      for (const env of recipient_envelopes) {
        if (!allowedUsers.has(env.user_id)) {
          throw new CreateRoomError(
            400,
            `Recipient ${env.user_id} is not authorized for this room.`,
          );
        }
      }

      const insertRes = await client.query<{
        id: string;
        expires_at: Date;
        created_at: Date;
      }>(
        `INSERT INTO exchange_rooms (
           id,
           creator_user_id,
           organization_id,
           matter_id,
           storage_org_id,
           status,
           encrypted_room_meta,
           access_verifier_hash,
           pin_required,
           pin_salt,
           pin_verifier_hash,
           max_items,
           max_total_bytes,
           expires_at
         )
         VALUES (
           $1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, $10, $11, $12,
           NOW() + make_interval(secs => $13)
         )
         RETURNING id, expires_at, created_at`,
        [
          room_id,
          userId,
          organization_id,
          resolvedMatterId,
          storageOrgId,
          Buffer.from(decodeBase64Url(encrypted_room_meta)),
          accessVerifierHash,
          hasPin,
          pin_salt ? Buffer.from(decodeBase64Url(pin_salt)) : null,
          pinVerifierHash,
          resolvedMaxItems,
          resolvedMaxTotalBytes,
          ttl_seconds,
        ],
      );
      const roomRow = insertRes.rows[0]!;

      for (const env of recipient_envelopes) {
        const keyVersion =
          env.recipient_key_version ?? allowedUsers.get(env.user_id) ?? 1;
        await client.query(
          `INSERT INTO room_key_envelopes (
             room_id,
             recipient_user_id,
             recipient_key_version,
             ephemeral_public_key,
             wrapped_room_key
           )
           VALUES ($1, $2, $3, $4, $5)`,
          [
            roomRow.id,
            env.user_id,
            keyVersion,
            Buffer.from(decodeBase64Url(env.ephemeral_public_key)),
            Buffer.from(decodeBase64Url(env.wrapped_room_key)),
          ],
        );
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: organization_id ? "org" : "user",
        scopeId: organization_id ?? userId,
        actorUserId: userId,
        eventType: "room.created",
        targetId: roomRow.id,
        metadata: {
          pin_required: hasPin,
          ttl_seconds,
          max_items: resolvedMaxItems,
          byos_storage: Boolean(storageOrgId),
        },
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId,
        organizationId: organization_id,
        eventType: "room.created",
        data: {
          room_id: roomRow.id,
          organization_id,
          pin_required: hasPin,
        },
      });

      return roomRow;
    });

    void emitSentinelSignal({
      signalType: "transfer.created",
      severity: "info",
      routeKey: "POST /api/rooms",
      statusCode: 201,
      ruleKey: "transfer.velocity_spike",
      actor: actorCtx,
      orgId: organization_id,
      ipHash: clientIpHash,
      targetType: "user",
      targetId: userId,
      byteCount: resolvedMaxTotalBytes,
      planTier,
      maturityBand: classifyAccountMaturityBand(
        new Date(auth.user.createdAt),
      ),
      metadata: {
        resource_kind: "room",
        plan_tier: planTier,
      },
    }).catch(() => undefined);

    return jsonNoStore(
      {
        room: {
          id: created.id,
          organization_id,
          matter_id: resolvedMatterId,
          storage_org_id: storageOrgId,
          pin_required: hasPin,
          max_items: resolvedMaxItems,
          max_total_bytes: resolvedMaxTotalBytes,
          expires_at: created.expires_at.toISOString(),
          created_at: created.created_at.toISOString(),
        },
      },
      201,
    );
  } catch (err) {
    if (err instanceof CreateRoomError) {
      return jsonNoStore(
        { error: err.message, ...(err.code ? { code: err.code } : {}) },
        err.status,
      );
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "23505"
    ) {
      return jsonNoStore(
        { error: "An exchange room with this identifier already exists." },
        409,
      );
    }
    throw err;
  }
}
