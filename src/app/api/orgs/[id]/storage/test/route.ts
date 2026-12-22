import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query } from "@/lib/db";
import {
  checkOrgCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgRole } from "@/lib/orgs/validation";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { validateByosStorageTarget } from "@/lib/security/ssrf";
import { decryptByosCredential } from "@/lib/storage/byos-crypto";
import { upsertOrgStorageSchema } from "@/lib/storage/byos-validation";
import { testByosConnection } from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface StoredCredentialsRow {
  endpoint: string;
  region: string;
  bucket: string;
  force_path_style: boolean;
  encrypted_access_key_id: Buffer;
  encrypted_secret_access_key: Buffer;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;
  if (auth.authType !== "session") {
    return jsonNoStore(
      { error: "Interactive session is required for BYOS storage management." },
      403,
    );
  }

  const limited = await enforceUserRateLimit(
    auth.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  const { id: orgId } = await context.params;
  if (!orgIdSchema.safeParse(orgId).success) {
    return jsonNoStore({ error: "Invalid organization identifier." }, 400);
  }
  const scopeDenied = assertApiKeyOrgAccess(auth, orgId);
  if (scopeDenied) return scopeDenied;

  const orgRes = await query<{
    owner_plan_tier: string;
    owner_plan_override_tier: string | null;
    owner_plan_override_expires_at: Date | null;
    member_role: OrgRole | null;
  }>(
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
  const org = orgRes.rows[0];
  if (!org || !org.member_role) {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }
  if (org.member_role !== "owner" && org.member_role !== "admin") {
    return jsonNoStore(
      { error: "Only organization owners or admins can test BYOS storage." },
      403,
    );
  }
  const mfaDenied = await assertOrgMemberMfa(auth.user.id, orgId);
  if (mfaDenied) return mfaDenied;
  const teamViolation = checkOrgCreateEntitlement(
    resolveEffectivePlanTier(
      org.owner_plan_tier,
      org.owner_plan_override_tier,
      org.owner_plan_override_expires_at,
    ),
  );
  if (teamViolation) {
    return planUpgradeRequiredResponse(teamViolation);
  }

  let bodyText = "";
  try {
    bodyText = await request.text();
  } catch {
    bodyText = "";
  }

  let testSavedConfig = false;
  let endpoint: string;
  let region: string;
  let bucket: string;
  let forcePathStyle: boolean;
  let accessKeyId: string;
  let secretAccessKey: string;

  if (bodyText.trim().length > 0) {
    let rawBody: unknown;
    try {
      rawBody = JSON.parse(bodyText);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
    const parsed = upsertOrgStorageSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonNoStore(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid BYOS storage test parameters.",
        },
        400,
      );
    }
    endpoint = parsed.data.endpoint;
    region = parsed.data.region;
    bucket = parsed.data.bucket;
    forcePathStyle = parsed.data.force_path_style;
    accessKeyId = parsed.data.access_key_id;
    secretAccessKey = parsed.data.secret_access_key;
  } else {
    const savedRes = await query<StoredCredentialsRow>(
      `SELECT
         endpoint,
         region,
         bucket,
         force_path_style,
         encrypted_access_key_id,
         encrypted_secret_access_key
       FROM org_storage_configs
       WHERE organization_id = $1
       LIMIT 1`,
      [orgId],
    );
    const saved = savedRes.rows[0];
    if (!saved) {
      return jsonNoStore(
        { error: "No BYOS storage configuration is saved for this organization." },
        404,
      );
    }
    testSavedConfig = true;
    endpoint = saved.endpoint;
    region = saved.region;
    bucket = saved.bucket;
    forcePathStyle = saved.force_path_style;
    [accessKeyId, secretAccessKey] = await Promise.all([
      decryptByosCredential(
        orgId,
        "access_key_id",
        new Uint8Array(saved.encrypted_access_key_id),
      ),
      decryptByosCredential(
        orgId,
        "secret_access_key",
        new Uint8Array(saved.encrypted_secret_access_key),
      ),
    ]);
  }

  const ssrfCheck = await validateByosStorageTarget({
    endpoint,
    bucket,
    forcePathStyle,
  });
  if (!ssrfCheck.ok) {
    return jsonNoStore({ error: ssrfCheck.error }, 400);
  }

  try {
    const probe = await testByosConnection({
      endpoint: ssrfCheck.normalizedEndpoint,
      region,
      bucket,
      forcePathStyle,
      accessKeyId,
      secretAccessKey,
    });

    if (testSavedConfig) {
      await query(
        `UPDATE org_storage_configs
         SET verified_at = NOW()
         WHERE organization_id = $1`,
        [orgId],
      );
    }

    return jsonNoStore({
      ok: true,
      latency_ms: probe.latencyMs,
    });
  } catch {
    return jsonNoStore(
      {
        error:
          "Could not verify bucket access with the supplied endpoint, region, bucket name, or credentials.",
      },
      502,
    );
  }
}
