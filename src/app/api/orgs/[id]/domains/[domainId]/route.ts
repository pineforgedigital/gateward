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
import { deleteCloudflareCustomHostname } from "@/lib/orgs/cloudflare-hostnames";
import { invalidateCustomDomainCache } from "@/lib/orgs/domains";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface OrgAccessRow {
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  member_role: OrgRole | null;
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; domainId: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;
  if (auth.authType !== "session") {
    return jsonNoStore(
      { error: "Interactive session is required to delete custom domains." },
      403,
    );
  }

  const limited = await enforceUserRateLimit(
    auth.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  const { id: orgId, domainId } = await context.params;
  if (
    !orgIdSchema.safeParse(orgId).success ||
    !orgIdSchema.safeParse(domainId).success
  ) {
    return jsonNoStore({ error: "Invalid identifier." }, 400);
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
  if (org.member_role !== "owner" && org.member_role !== "admin") {
    return jsonNoStore(
      { error: "Only organization owners or admins can remove custom domains." },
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

  const ipHash = hashClientIp(request);
  const deleted = await withTransaction(async (client) => {
    const delRes = await client.query<{ id: string; hostname: string }>(
      `DELETE FROM org_custom_domains
       WHERE id = $1
         AND organization_id = $2
       RETURNING id, hostname`,
      [domainId, orgId],
    );
    const row = delRes.rows[0];
    if (!row) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "org",
      scopeId: orgId,
      actorUserId: auth.user.id,
      eventType: "domain.deleted",
      targetId: row.id,
      metadata: {
        hostname: row.hostname,
      },
      ipHash,
    });

    return row;
  });

  if (!deleted) {
    return jsonNoStore({ error: "Custom domain not found." }, 404);
  }

  invalidateCustomDomainCache(deleted.hostname);
  await deleteCloudflareCustomHostname(deleted.hostname).catch(() => undefined);

  return jsonNoStore({ ok: true, id: deleted.id, hostname: deleted.hostname });
}
