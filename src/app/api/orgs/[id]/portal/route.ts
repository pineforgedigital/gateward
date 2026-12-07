import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { updateOrgPortalSchema } from "@/lib/orgs/portal";
import { canManageBranding } from "@/lib/orgs/rbac";
import {
  orgIdSchema,
  type OrgMemberStatus,
  type OrgRole,
} from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class PortalConfigError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface OrgPortalRow {
  id: string;
  slug: string;
  portal_enabled: boolean;
  portal_slug: string | null;
  portal_headline: string | null;
  portal_description: string | null;
  my_role: OrgRole | null;
  my_status: OrgMemberStatus | null;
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

  const res = await query<OrgPortalRow>(
    `SELECT
       o.id,
       o.slug,
       o.portal_enabled,
       o.portal_slug,
       o.portal_headline,
       o.portal_description,
       om.role AS my_role,
       om.status AS my_status
     FROM organizations o
     LEFT JOIN organization_members om
       ON om.organization_id = o.id
      AND om.user_id = $2
     WHERE o.id = $1
     LIMIT 1`,
    [orgId, session.user.id],
  );

  const row = res.rows[0];
  if (!row || row.my_status !== "active") {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }

  return jsonNoStore({
    portal: {
      organization_id: row.id,
      portal_enabled: row.portal_enabled,
      portal_slug: row.portal_slug,
      portal_headline: row.portal_headline,
      portal_description: row.portal_description,
    },
  });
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

  const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId);
  if (mfaDenied) return mfaDenied;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateOrgPortalSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid firm portal settings.",
      },
      400,
    );
  }

  const ipHash = hashClientIp(request);

  try {
    const updated = await withTransaction(async (client) => {
      const lookupRes = await client.query<OrgPortalRow>(
        `SELECT
           o.id,
           o.slug,
           o.portal_enabled,
           o.portal_slug,
           o.portal_headline,
           o.portal_description,
           om.role AS my_role,
           om.status AS my_status
         FROM organizations o
         LEFT JOIN organization_members om
           ON om.organization_id = o.id
          AND om.user_id = $2
         WHERE o.id = $1
         LIMIT 1
         FOR UPDATE OF o`,
        [orgId, session.user.id],
      );
      const row = lookupRes.rows[0];
      if (!row || row.my_status !== "active") {
        throw new PortalConfigError(404, "Organization not found.");
      }
      if (!row.my_role || !canManageBranding(row.my_role)) {
        throw new PortalConfigError(
          403,
          "Only organization owners or admins can configure the Firm Portal.",
        );
      }

      const nextEnabled =
        parsed.data.portal_enabled ?? row.portal_enabled;
      const nextSlug =
        parsed.data.portal_slug !== undefined
          ? parsed.data.portal_slug
          : row.portal_slug;
      const nextHeadline =
        parsed.data.portal_headline !== undefined
          ? parsed.data.portal_headline
          : row.portal_headline;
      const nextDescription =
        parsed.data.portal_description !== undefined
          ? parsed.data.portal_description
          : row.portal_description;

      if (nextEnabled && !nextSlug) {
        throw new PortalConfigError(
          400,
          "A unique portal_slug (3-48 characters) is required when enabling the Firm Portal.",
        );
      }

      const updateRes = await client.query<{
        id: string;
        portal_enabled: boolean;
        portal_slug: string | null;
        portal_headline: string | null;
        portal_description: string | null;
      }>(
        `UPDATE organizations
         SET portal_enabled = $2,
             portal_slug = $3,
             portal_headline = $4,
             portal_description = $5
         WHERE id = $1
         RETURNING id, portal_enabled, portal_slug, portal_headline, portal_description`,
        [orgId, nextEnabled, nextSlug, nextHeadline, nextDescription],
      );
      const updatedRow = updateRes.rows[0]!;

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: session.user.id,
        eventType: "portal.updated",
        targetId: orgId,
        metadata: {
          portal_enabled: updatedRow.portal_enabled,
          portal_slug: updatedRow.portal_slug,
        },
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: null,
        organizationId: orgId,
        eventType: "portal.updated",
        data: {
          organization_id: orgId,
          portal_enabled: updatedRow.portal_enabled,
          portal_slug: updatedRow.portal_slug,
        },
      });

      return updatedRow;
    });

    return jsonNoStore({
      portal: {
        organization_id: updated.id,
        portal_enabled: updated.portal_enabled,
        portal_slug: updated.portal_slug,
        portal_headline: updated.portal_headline,
        portal_description: updated.portal_description,
      },
    });
  } catch (err) {
    if (err instanceof PortalConfigError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "23505"
    ) {
      return jsonNoStore(
        { error: "That Firm Portal URL slug is already taken." },
        409,
      );
    }
    throw err;
  }
}
