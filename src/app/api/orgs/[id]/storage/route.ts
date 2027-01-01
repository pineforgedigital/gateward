import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  checkOrgCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { validateByosStorageTarget } from "@/lib/security/ssrf";
import {
  decryptByosCredential,
  encryptByosCredential,
  maskAccessKeyId,
} from "@/lib/storage/byos-crypto";
import { upsertOrgStorageSchema } from "@/lib/storage/byos-validation";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface OrgAccessRow {
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  member_role: OrgRole | null;
}

interface StoredOrgConfigRow {
  organization_id: string;
  endpoint: string;
  region: string;
  bucket: string;
  force_path_style: boolean;
  encrypted_access_key_id: Buffer;
  enabled: boolean;
  verified_at: Date | null;
  updated_at: Date;
}

async function authorizeByosAdmin(
  request: Request,
  orgId: string,
  requireSessionCookie: boolean,
): Promise<
  | { ok: true; userId: string }
  | { ok: false; response: Response }
> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return { ok: false, response: authResult.response };
  }
  const auth = authResult.auth;
  if (requireSessionCookie && auth.authType !== "session") {
    return {
      ok: false,
      response: jsonNoStore(
        { error: "Interactive session is required for BYOS storage management." },
        403,
      ),
    };
  }
  if (!orgIdSchema.safeParse(orgId).success) {
    return {
      ok: false,
      response: jsonNoStore({ error: "Invalid organization identifier." }, 400),
    };
  }
  const scopeDenied = assertApiKeyOrgAccess(auth, orgId);
  if (scopeDenied) {
    return { ok: false, response: scopeDenied };
  }

  const orgRes = await query<OrgAccessRow>(
    `SELECT
       owner_u.plan_tier AS owner_plan_tier,
       owner_u.plan_override_tier AS owner_plan_override_tier,
       owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
       om.role AS member_role
     FROM organizations o
     JOIN users owner_u ON owner_u.id = o.owner_id
     LEFT JOIN organization_members om
       ON om.organization_id = o.id
      AND om.user_id = $2
      AND om.status = 'active'
     WHERE o.id = $1
     LIMIT 1`,
    [orgId, auth.user.id],
  );
  const row = orgRes.rows[0];
  if (!row || !row.member_role) {
    return {
      ok: false,
      response: jsonNoStore({ error: "Organization not found." }, 404),
    };
  }

  if (row.member_role !== "owner" && row.member_role !== "admin") {
    return {
      ok: false,
      response: jsonNoStore(
        { error: "Only organization owners or admins can manage BYOS storage." },
        403,
      ),
    };
  }

  const mfaDenied = await assertOrgMemberMfa(auth.user.id, orgId);
  if (mfaDenied) {
    return { ok: false, response: mfaDenied };
  }

  const teamViolation = checkOrgCreateEntitlement(
    resolveEffectivePlanTier(
      row.owner_plan_tier,
      row.owner_plan_override_tier,
      row.owner_plan_override_expires_at,
    ),
  );
  if (teamViolation) {
    return { ok: false, response: planUpgradeRequiredResponse(teamViolation) };
  }

  return { ok: true, userId: auth.user.id };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: orgId } = await context.params;
  const authCheck = await authorizeByosAdmin(request, orgId, true);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  const res = await query<StoredOrgConfigRow>(
    `SELECT
       organization_id,
       endpoint,
       region,
       bucket,
       force_path_style,
       encrypted_access_key_id,
       enabled,
       verified_at,
       updated_at
     FROM org_storage_configs
     WHERE organization_id = $1
     LIMIT 1`,
    [orgId],
  );
  const row = res.rows[0];
  if (!row) {
    return jsonNoStore({ config: null });
  }

  let preview = "****";
  try {
    const rawAccessKeyId = await decryptByosCredential(
      orgId,
      "access_key_id",
      new Uint8Array(row.encrypted_access_key_id),
    );
    preview = maskAccessKeyId(rawAccessKeyId);
  } catch {
    preview = "****";
  }

  return jsonNoStore({
    config: {
      organizationId: row.organization_id,
      endpoint: row.endpoint,
      region: row.region,
      bucket: row.bucket,
      forcePathStyle: row.force_path_style,
      enabled: row.enabled,
      accessKeyIdPreview: preview,
      verifiedAt: row.verified_at ? row.verified_at.toISOString() : null,
      updatedAt: row.updated_at.toISOString(),
    },
  });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: orgId } = await context.params;
  const authCheck = await authorizeByosAdmin(request, orgId, true);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  const limited = await enforceUserRateLimit(
    authCheck.userId,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = upsertOrgStorageSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid BYOS storage configuration parameters.",
      },
      400,
    );
  }

  const {
    endpoint,
    region,
    bucket,
    force_path_style,
    access_key_id,
    secret_access_key,
    enabled,
  } = parsed.data;

  const ssrfCheck = await validateByosStorageTarget({
    endpoint,
    bucket,
    forcePathStyle: force_path_style,
  });
  if (!ssrfCheck.ok) {
    return jsonNoStore({ error: ssrfCheck.error }, 400);
  }

  const normalizedEndpoint = ssrfCheck.normalizedEndpoint;
  const [encAccessKey, encSecretKey] = await Promise.all([
    encryptByosCredential(orgId, "access_key_id", access_key_id),
    encryptByosCredential(orgId, "secret_access_key", secret_access_key),
  ]);

  const ipHash = hashClientIp(request);
  const saved = await withTransaction(async (client) => {
    const res = await client.query<StoredOrgConfigRow>(
      `INSERT INTO org_storage_configs (
         organization_id,
         endpoint,
         region,
         bucket,
         force_path_style,
         encrypted_access_key_id,
         encrypted_secret_access_key,
         enabled,
         verified_at,
         updated_by,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, NOW())
       ON CONFLICT (organization_id) DO UPDATE SET
         endpoint = EXCLUDED.endpoint,
         region = EXCLUDED.region,
         bucket = EXCLUDED.bucket,
         force_path_style = EXCLUDED.force_path_style,
         encrypted_access_key_id = EXCLUDED.encrypted_access_key_id,
         encrypted_secret_access_key = EXCLUDED.encrypted_secret_access_key,
         enabled = EXCLUDED.enabled,
         verified_at = NULL,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
       RETURNING
         organization_id,
         endpoint,
         region,
         bucket,
         force_path_style,
         encrypted_access_key_id,
         enabled,
         verified_at,
         updated_at`,
      [
        orgId,
        normalizedEndpoint,
        region,
        bucket,
        force_path_style,
        Buffer.from(encAccessKey),
        Buffer.from(encSecretKey),
        enabled,
        authCheck.userId,
      ],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "org",
      scopeId: orgId,
      actorUserId: authCheck.userId,
      eventType: "storage.updated",
      targetId: orgId,
      metadata: {
        endpoint: normalizedEndpoint,
        region,
        bucket,
        force_path_style,
        enabled,
      },
      ipHash,
    });

    return res.rows[0]!;
  });

  return jsonNoStore({
    config: {
      organizationId: saved.organization_id,
      endpoint: saved.endpoint,
      region: saved.region,
      bucket: saved.bucket,
      forcePathStyle: saved.force_path_style,
      enabled: saved.enabled,
      accessKeyIdPreview: maskAccessKeyId(access_key_id),
      verifiedAt: saved.verified_at ? saved.verified_at.toISOString() : null,
      updatedAt: saved.updated_at.toISOString(),
    },
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: orgId } = await context.params;
  const authCheck = await authorizeByosAdmin(request, orgId, true);
  if (!authCheck.ok) {
    return authCheck.response;
  }

  const limited = await enforceUserRateLimit(
    authCheck.userId,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  const ipHash = hashClientIp(request);
  const outcome = await withTransaction(async (client) => {
    const lockRes = await client.query<{ organization_id: string }>(
      `SELECT organization_id
       FROM org_storage_configs
       WHERE organization_id = $1
       FOR UPDATE`,
      [orgId],
    );
    if (!lockRes.rows[0]) {
      return { kind: "not_found" as const };
    }

    const activeRes = await client.query<{
      transfer_count: number;
      room_count: number;
    }>(
      `SELECT
         (
           SELECT COUNT(*)::int
           FROM transfers
           WHERE storage_org_id = $1
             AND storage_purged_at IS NULL
         ) AS transfer_count,
         (
           SELECT COUNT(*)::int
           FROM exchange_rooms
           WHERE storage_org_id = $1
             AND storage_purged_at IS NULL
         ) AS room_count`,
      [orgId],
    );
    const activeTransferCount = activeRes.rows[0]?.transfer_count ?? 0;
    const activeRoomCount = activeRes.rows[0]?.room_count ?? 0;
    if (activeTransferCount > 0 || activeRoomCount > 0) {
      return {
        kind: "active_transfers" as const,
        activeCount: activeTransferCount,
        activeRoomCount,
      };
    }

    const delRes = await client.query<{ organization_id: string }>(
      `DELETE FROM org_storage_configs
       WHERE organization_id = $1
       RETURNING organization_id`,
      [orgId],
    );

    if ((delRes.rowCount ?? 0) > 0) {
      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: authCheck.userId,
        eventType: "storage.deleted",
        targetId: orgId,
        metadata: {},
        ipHash,
      });
    }

    return {
      kind: "deleted" as const,
      deleted: (delRes.rowCount ?? 0) > 0,
    };
  });

  if (outcome.kind === "active_transfers") {
    return jsonNoStore(
      {
        error:
          "Burn or wait for active BYOS transfers and exchange rooms to purge before removing storage configuration.",
        code: "BYOS_ACTIVE_TRANSFERS_EXIST",
        active_transfer_count: outcome.activeCount,
        active_room_count: outcome.activeRoomCount,
      },
      409,
    );
  }

  return jsonNoStore({ ok: true, deleted: outcome.deleted });
}
