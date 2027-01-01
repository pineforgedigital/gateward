import { z } from "zod";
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
import {
  type CloudflareHostnameStatus,
  extractCaaAuthorityFromErrors,
  getCloudflareCustomHostnameStatus,
  resolveCloudflareHostnamesConfig,
  resolveCustomDomainCnameTarget,
  resolveMaxGlobalCustomDomains,
} from "@/lib/orgs/cloudflare-hostnames";
import {
  buildDomainVerificationTxtName,
  generateDomainVerificationToken,
  validateCustomHostname,
} from "@/lib/orgs/domains";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const createDomainSchema = z.object({
  hostname: z.string().trim().min(1).max(253),
});

interface OrgAccessRow {
  owner_plan_tier: string;
  owner_plan_override_tier?: string | null;
  owner_plan_override_expires_at?: Date | null;
  member_role: OrgRole | null;
}

interface CustomDomainRow {
  id: string;
  organization_id: string;
  hostname: string;
  verification_token: string;
  status: "pending" | "verified";
  verified_at: Date | null;
  created_at: Date;
}

function serializeDomain(
  row: CustomDomainRow,
  liveStatus?: CloudflareHostnameStatus | null,
) {
  const validationErrors = liveStatus?.validationErrors ?? [];
  return {
    id: row.id,
    organizationId: row.organization_id,
    hostname: row.hostname,
    txtRecordName: buildDomainVerificationTxtName(row.hostname),
    verificationToken: row.verification_token,
    status: row.status,
    verifiedAt: row.verified_at ? row.verified_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    sslStatus: liveStatus?.sslStatus ?? null,
    validationErrors,
    caaBlockedAuthority: extractCaaAuthorityFromErrors(validationErrors),
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;

  const { id: orgId } = await context.params;
  if (!orgIdSchema.safeParse(orgId).success) {
    return jsonNoStore({ error: "Invalid organization identifier." }, 400);
  }
  const scopeDenied = assertApiKeyOrgAccess(auth, orgId);
  if (scopeDenied) return scopeDenied;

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
  const org = orgRes.rows[0];
  if (!org || !org.member_role) {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }

  const domainsRes = await query<CustomDomainRow>(
    `SELECT id, organization_id, hostname, verification_token, status, verified_at, created_at
     FROM org_custom_domains
     WHERE organization_id = $1
     ORDER BY created_at DESC`,
    [orgId],
  );

  const cfConfigured = resolveCloudflareHostnamesConfig() !== null;
  const serializedDomains = await Promise.all(
    domainsRes.rows.map(async (row) => {
      if (cfConfigured && row.status === "verified") {
        const liveStatus = await getCloudflareCustomHostnameStatus(row.hostname);
        return serializeDomain(row, liveStatus);
      }
      return serializeDomain(row, null);
    }),
  );

  const maxGlobalCustomDomains = resolveMaxGlobalCustomDomains();
  return jsonNoStore({
    domains: serializedDomains,
    cnameTarget: resolveCustomDomainCnameTarget(),
    maxGlobalCustomDomains,
  });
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
      { error: "Interactive session is required to manage custom domains." },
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

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createDomainSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid hostname payload." },
      400,
    );
  }

  const hostnameCheck = validateCustomHostname(parsed.data.hostname);
  if (!hostnameCheck.ok) {
    return jsonNoStore({ error: hostnameCheck.error }, 400);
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
  const org = orgRes.rows[0];
  if (!org || !org.member_role) {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }
  if (org.member_role !== "owner" && org.member_role !== "admin") {
    return jsonNoStore(
      { error: "Only organization owners or admins can register custom domains." },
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

  const token = generateDomainVerificationToken();
  const ipHash = hashClientIp(request);

  try {
    const created = await withTransaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('gateward:org-domains:' || $1, 0))`,
        [orgId],
      );
      const countRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM org_custom_domains
         WHERE organization_id = $1`,
        [orgId],
      );
      if ((countRes.rows[0]?.count ?? 0) >= 10) {
        return null;
      }

      const insertRes = await client.query<CustomDomainRow>(
        `INSERT INTO org_custom_domains (
           organization_id,
           hostname,
           verification_token,
           status
         )
         VALUES ($1, $2, $3, 'pending')
         RETURNING id, organization_id, hostname, verification_token, status, verified_at, created_at`,
        [orgId, hostnameCheck.hostname, token],
      );
      const row = insertRes.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: auth.user.id,
        eventType: "domain.added",
        targetId: row.id,
        metadata: {
          hostname: row.hostname,
        },
        ipHash,
      });

      return row;
    });

    if (!created) {
      return jsonNoStore(
        { error: "Custom domain limit (10) reached for this organization." },
        400,
      );
    }

    return jsonNoStore(
      {
        domain: serializeDomain(created),
        cnameTarget: resolveCustomDomainCnameTarget(),
      },
      201,
    );
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "23505"
    ) {
      return jsonNoStore(
        { error: "This custom domain is already registered." },
        409,
      );
    }
    throw err;
  }
}
