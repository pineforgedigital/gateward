import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { getOrgPolicy, updateOrgPolicySchema } from "@/lib/orgs/policies";
import { assertOrgMemberMfa, isUserMfaCompliant } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

class PolicyRouteError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly response?: Response;

  constructor(status: number, message: string, code?: string, response?: Response) {
    super(message);
    this.status = status;
    this.code = code;
    this.response = response;
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id: orgId } = await context.params;
  if (!orgIdSchema.safeParse(orgId).success) {
    return jsonNoStore({ error: "Invalid organization identifier." }, 400);
  }
  const scopeDenied = assertApiKeyOrgAccess(session, orgId);
  if (scopeDenied) return scopeDenied;

  const memberRes = await query<{ role: OrgRole }>(
    `SELECT role
     FROM organization_members
     WHERE organization_id = $1
       AND user_id = $2
       AND status = 'active'
     LIMIT 1`,
    [orgId, session.user.id],
  );
  if (memberRes.rows.length === 0) {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }

  const policy = await getOrgPolicy(orgId);
  return jsonNoStore({ policy });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  const { id: orgId } = await context.params;
  if (!orgIdSchema.safeParse(orgId).success) {
    return jsonNoStore({ error: "Invalid organization identifier." }, 400);
  }
  const scopeDenied = assertApiKeyOrgAccess(session, orgId);
  if (scopeDenied) return scopeDenied;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateOrgPolicySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid organization security policy payload.",
      },
      400,
    );
  }

  const {
    require_pin,
    require_split_key_email,
    force_burn_after_view,
    enforce_watermark_preview,
    require_member_mfa,
    max_ttl_seconds,
    allowed_recipient_domains,
  } = parsed.data;
  const ipHash = hashClientIp(request);

  try {
    const policy = await withTransaction(async (client) => {
      const memberRes = await client.query<{ role: OrgRole }>(
        `SELECT role
         FROM organization_members
         WHERE organization_id = $1
           AND user_id = $2
           AND status = 'active'
         LIMIT 1`,
        [orgId, session.user.id],
      );
      const actor = memberRes.rows[0];
      if (!actor) {
        throw new PolicyRouteError(404, "Organization not found.");
      }
      if (actor.role !== "owner" && actor.role !== "admin") {
        throw new PolicyRouteError(
          403,
          "Only organization owners or admins can update security policies.",
        );
      }

      const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId, client);
      if (mfaDenied) {
        throw new PolicyRouteError(403, "ORG_MFA_REQUIRED", "ORG_MFA_REQUIRED", mfaDenied);
      }

      if (require_member_mfa) {
        const actorCompliant = await isUserMfaCompliant(
          session.user.id,
          client,
        );
        if (!actorCompliant) {
          throw new PolicyRouteError(
            409,
            "Enroll a Passkey or Authenticator App (MFA) on your own account before enabling mandatory member MFA.",
            "MFA_REQUIRED_TO_ENABLE",
          );
        }
      }

      const upsertRes = await client.query<{
        organization_id: string;
        require_pin: boolean;
        require_split_key_email: boolean;
        force_burn_after_view: boolean;
        enforce_watermark_preview: boolean;
        require_member_mfa: boolean;
        max_ttl_seconds: number | null;
        allowed_recipient_domains: string[];
        updated_by: string | null;
        updated_at: Date;
      }>(
        `INSERT INTO org_policies (
           organization_id,
           require_pin,
           require_split_key_email,
           force_burn_after_view,
           enforce_watermark_preview,
           require_member_mfa,
           max_ttl_seconds,
           allowed_recipient_domains,
           updated_by,
           updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, NOW())
         ON CONFLICT (organization_id) DO UPDATE SET
           require_pin = EXCLUDED.require_pin,
           require_split_key_email = EXCLUDED.require_split_key_email,
           force_burn_after_view = EXCLUDED.force_burn_after_view,
           enforce_watermark_preview = EXCLUDED.enforce_watermark_preview,
           require_member_mfa = EXCLUDED.require_member_mfa,
           max_ttl_seconds = EXCLUDED.max_ttl_seconds,
           allowed_recipient_domains = EXCLUDED.allowed_recipient_domains,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING
           organization_id,
           require_pin,
           require_split_key_email,
           force_burn_after_view,
           enforce_watermark_preview,
           require_member_mfa,
           max_ttl_seconds,
           allowed_recipient_domains,
           updated_by,
           updated_at`,
        [
          orgId,
          require_pin,
          require_split_key_email,
          force_burn_after_view,
          enforce_watermark_preview,
          require_member_mfa,
          max_ttl_seconds,
          allowed_recipient_domains,
          session.user.id,
        ],
      );
      const saved = upsertRes.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: session.user.id,
        eventType: "policy.updated",
        targetId: orgId,
        metadata: {
          require_pin,
          require_split_key_email,
          force_burn_after_view,
          enforce_watermark_preview,
          require_member_mfa,
          max_ttl_seconds,
          allowed_domain_count: allowed_recipient_domains.length,
        },
        ipHash,
      });

      return {
        organizationId: saved.organization_id,
        requirePin: saved.require_pin,
        requireSplitKeyEmail: saved.require_split_key_email,
        forceBurnAfterView: saved.force_burn_after_view,
        enforceWatermarkPreview: saved.enforce_watermark_preview,
        requireMemberMfa: saved.require_member_mfa,
        maxTtlSeconds: saved.max_ttl_seconds,
        allowedRecipientDomains: saved.allowed_recipient_domains ?? [],
        updatedBy: saved.updated_by,
        updatedAt: saved.updated_at.toISOString(),
      };
    });

    return jsonNoStore({ policy });
  } catch (error) {
    if (error instanceof PolicyRouteError) {
      if (error.response) {
        return error.response;
      }
      return jsonNoStore(
        error.code
          ? { error: error.message, code: error.code }
          : { error: error.message },
        error.status,
      );
    }
    throw error;
  }
}
