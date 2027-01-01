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
  deleteCloudflareCustomHostname,
  ensureCloudflareCustomHostname,
  extractCaaAuthorityFromErrors,
  resolveCustomDomainCnameTarget,
  resolveMaxGlobalCustomDomains,
} from "@/lib/orgs/cloudflare-hostnames";
import {
  buildDomainVerificationTxtName,
  invalidateCustomDomainCache,
  verifyCustomDomainTxt,
} from "@/lib/orgs/domains";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const verifyBodySchema = z
  .object({
    dev_override_txt: z.string().trim().max(128).optional(),
  })
  .default({});

interface OrgAccessRow {
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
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

export async function POST(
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
      { error: "Interactive session is required to verify custom domains." },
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

  let devOverrideTxt: string | null = null;
  const bodyText = await request.text().catch(() => "");
  if (bodyText.trim().length > 0) {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyText);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
    const parsed = verifyBodySchema.safeParse(rawJson);
    if (!parsed.success) {
      return jsonNoStore({ error: "Invalid verification payload." }, 400);
    }
    devOverrideTxt = parsed.data.dev_override_txt ?? null;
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
      { error: "Only organization owners or admins can verify custom domains." },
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

  const domainRes = await query<CustomDomainRow>(
    `SELECT id, organization_id, hostname, verification_token, status, verified_at, created_at
     FROM org_custom_domains
     WHERE id = $1
       AND organization_id = $2
     LIMIT 1`,
    [domainId, orgId],
  );
  const domain = domainRes.rows[0];
  if (!domain) {
    return jsonNoStore({ error: "Custom domain not found." }, 404);
  }

  const txtCheck = await verifyCustomDomainTxt(
    domain.hostname,
    domain.verification_token,
    { devOverrideTxt },
  );
  if (!txtCheck.verified) {
    return jsonNoStore(
      {
        error: txtCheck.reason ?? "DNS TXT verification failed.",
        code: "DNS_TXT_VERIFICATION_FAILED",
      },
      422,
    );
  }

  const maxGlobalDomains = resolveMaxGlobalCustomDomains();
  if (maxGlobalDomains !== null && domain.status !== "verified") {
    const capRes = await withTransaction(async (client) => {
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('gateward:global-custom-domains', 0))`,
      );
      const countRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM org_custom_domains
         WHERE status = 'verified'
           AND id <> $1`,
        [domain.id],
      );
      return countRes.rows[0]?.count ?? 0;
    });
    if (capRes >= maxGlobalDomains) {
      return jsonNoStore(
        {
          error:
            "Custom domain capacity is temporarily full during Open Beta. Please try again later or contact support.",
          code: "GLOBAL_CUSTOM_DOMAIN_CAP_REACHED",
        },
        503,
      );
    }
  }

  let cfSslStatus: string | null = null;
  let cfValidationErrors: readonly string[] = [];
  let cfCreatedNew = false;
  try {
    const cfResult = await ensureCloudflareCustomHostname(domain.hostname);
    cfSslStatus = cfResult.sslStatus;
    cfValidationErrors = cfResult.validationErrors;
    cfCreatedNew = Boolean(cfResult.created);
  } catch (err) {
    return jsonNoStore(
      {
        error:
          err instanceof Error
            ? err.message
            : "Automatic HTTPS setup failed temporarily. Please try again in a minute.",
        code: "CLOUDFLARE_PROVISION_FAILED",
      },
      502,
    );
  }

  const ipHash = hashClientIp(request);
  let updated: CustomDomainRow | null;
  try {
    updated = await withTransaction(async (client) => {
      if (maxGlobalDomains !== null) {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended('gateward:global-custom-domains', 0))`,
        );
        const countRes = await client.query<{ count: number }>(
          `SELECT COUNT(*)::int AS count
           FROM org_custom_domains
           WHERE status = 'verified'
             AND id <> $1`,
          [domain.id],
        );
        if ((countRes.rows[0]?.count ?? 0) >= maxGlobalDomains) {
          return null;
        }
      }

      const updateRes = await client.query<CustomDomainRow>(
        `UPDATE org_custom_domains
         SET status = 'verified',
             verified_at = COALESCE(verified_at, NOW())
         WHERE id = $1
           AND organization_id = $2
         RETURNING id, organization_id, hostname, verification_token, status, verified_at, created_at`,
        [domain.id, orgId],
      );
      const row = updateRes.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: auth.user.id,
        eventType: "domain.verified",
        targetId: row.id,
        metadata: {
          hostname: row.hostname,
        },
        ipHash,
      });

      return row;
    });
  } catch (err) {
    if (cfCreatedNew) {
      await deleteCloudflareCustomHostname(domain.hostname).catch(
        () => undefined,
      );
    }
    throw err;
  }

  if (!updated) {
    if (cfCreatedNew) {
      await deleteCloudflareCustomHostname(domain.hostname).catch(
        () => undefined,
      );
    }
    return jsonNoStore(
      {
        error:
          "Custom domain capacity is temporarily full during Open Beta. Please try again later or contact support.",
        code: "GLOBAL_CUSTOM_DOMAIN_CAP_REACHED",
      },
      503,
    );
  }

  invalidateCustomDomainCache(updated.hostname);

  return jsonNoStore({
    domain: {
      id: updated.id,
      organizationId: updated.organization_id,
      hostname: updated.hostname,
      txtRecordName: buildDomainVerificationTxtName(updated.hostname),
      verificationToken: updated.verification_token,
      status: updated.status,
      verifiedAt: updated.verified_at ? updated.verified_at.toISOString() : null,
      createdAt: updated.created_at.toISOString(),
      sslStatus: cfSslStatus,
      validationErrors: cfValidationErrors,
      caaBlockedAuthority: extractCaaAuthorityFromErrors(cfValidationErrors),
      cnameTarget: resolveCustomDomainCnameTarget(),
    },
  });
}
