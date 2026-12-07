import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query } from "@/lib/db";
import {
  checkBrandingUpdateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { canManageBranding } from "@/lib/orgs/rbac";
import {
  orgIdSchema,
  type OrgMemberStatus,
  type OrgRole,
  updateOrgBrandingSchema,
} from "@/lib/orgs/validation";
import { sanitizeStoredBranding } from "@/lib/settings/branding";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface OrgAccessRow {
  id: string;
  name: string;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  my_role: OrgRole;
  my_status: OrgMemberStatus;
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

  const parsed = updateOrgBrandingSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid organization branding payload.",
      },
      400,
    );
  }

  const accessRes = await query<OrgAccessRow>(
    `SELECT
       o.id,
       o.name,
       o.brand_logo_url,
       o.brand_accent_hex,
       owner_u.plan_tier AS owner_plan_tier,
       owner_u.plan_override_tier AS owner_plan_override_tier,
       owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
       om.role AS my_role,
       om.status AS my_status
     FROM organizations o
     JOIN users owner_u ON owner_u.id = o.owner_id
     LEFT JOIN organization_members om
       ON om.organization_id = o.id
      AND om.user_id = $2
     WHERE o.id = $1
     LIMIT 1`,
    [orgId, session.user.id],
  );

  const row = accessRes.rows[0];
  if (!row || !row.my_status || row.my_status !== "active") {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }

  if (!canManageBranding(row.my_role)) {
    return jsonNoStore(
      { error: "Only organization owners or admins can update org branding." },
      403,
    );
  }

  const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId);
  if (mfaDenied) return mfaDenied;

  const violation = checkBrandingUpdateEntitlement(
    resolveEffectivePlanTier(
      row.owner_plan_tier,
      row.owner_plan_override_tier,
      row.owner_plan_override_expires_at,
    ),
    {
      brand_logo_url: parsed.data.brand_logo_url,
      brand_accent_hex: parsed.data.brand_accent_hex,
    },
  );
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  const updates: string[] = [];
  const values: unknown[] = [orgId];

  if (parsed.data.name !== undefined) {
    values.push(parsed.data.name);
    updates.push(`name = $${values.length}`);
  }
  if (parsed.data.brand_logo_url !== undefined) {
    values.push(parsed.data.brand_logo_url);
    updates.push(`brand_logo_url = $${values.length}`);
  }
  if (parsed.data.brand_accent_hex !== undefined) {
    values.push(parsed.data.brand_accent_hex);
    updates.push(`brand_accent_hex = $${values.length}`);
  }

  const updatedRes = await query<{
    id: string;
    name: string;
    brand_logo_url: string | null;
    brand_accent_hex: string | null;
  }>(
    `UPDATE organizations
     SET ${updates.join(", ")}
     WHERE id = $1
     RETURNING id, name, brand_logo_url, brand_accent_hex`,
    values,
  );

  const saved = updatedRes.rows[0];
  if (!saved) {
    return jsonNoStore({ error: "Organization not found." }, 404);
  }

  const sanitized = sanitizeStoredBranding({
    org_name: saved.name,
    brand_logo_url: saved.brand_logo_url,
    brand_accent_hex: saved.brand_accent_hex,
  });

  return jsonNoStore({
    organization_id: saved.id,
    name: saved.name,
    branding: {
      org_name: sanitized.orgName,
      brand_logo_url: sanitized.brandLogoUrl,
      brand_accent_hex: sanitized.brandAccentHex,
    },
  });
}
