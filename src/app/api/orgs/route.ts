import { randomBytes } from "node:crypto";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import {
  checkOrgCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import {
  getEffectiveOrgSeatAllowance,
  MAX_EXTRA_TEAM_SEATS,
  normalizePlanTier,
} from "@/lib/entitlements/plans";
import { loadUserOrganizationsWorkspace } from "@/lib/orgs/queries";
import { createOrgSchema, slugifyOrgName } from "@/lib/orgs/validation";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface CreatedOrgRow {
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  created_at: Date;
}

class SlugConflictError extends Error {}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const workspace = await loadUserOrganizationsWorkspace(session.user.id);
  const organizations = session.apiKeyOrganizationId
    ? workspace.organizations.filter(
        (org) => org.id === session.apiKeyOrganizationId,
      )
    : workspace.organizations;
  return jsonNoStore({
    organizations,
    pending_invites: session.apiKeyOrganizationId
      ? []
      : workspace.pendingInvites,
  });
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const scopeDenied = assertApiKeyOrgAccess(session, null);
  if (scopeDenied) return scopeDenied;

  const entitlementViolation = checkOrgCreateEntitlement(session.user.planTier);
  if (entitlementViolation) {
    return planUpgradeRequiredResponse(entitlementViolation);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createOrgSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid organization parameters.",
      },
      400,
    );
  }

  const explicitSlug = parsed.data.slug;
  const baseSlug = explicitSlug ?? slugifyOrgName(parsed.data.name);

  try {
    const created = await withTransaction(async (client) => {
      let resolvedSlug = baseSlug;
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM organizations WHERE slug = $1 LIMIT 1`,
        [resolvedSlug],
      );

      if (existing.rowCount && existing.rowCount > 0) {
        if (explicitSlug) {
          throw new SlugConflictError();
        }
        resolvedSlug = `${baseSlug}-${randomBytes(3).toString("hex")}`.slice(
          0,
          48,
        );
      }

      const orgRes = await client.query<CreatedOrgRow>(
        `INSERT INTO organizations (name, slug, owner_id)
         VALUES ($1, $2, $3)
         RETURNING id, name, slug, owner_id, created_at`,
        [parsed.data.name, resolvedSlug, session.user.id],
      );
      const org = orgRes.rows[0];
      if (!org) {
        throw new Error("Failed to insert organization.");
      }

      const memberRes = await client.query<{
        id: string;
        created_at: Date;
        joined_at: Date;
      }>(
        `INSERT INTO organization_members (
           organization_id,
           user_id,
           role,
           status,
           invited_by,
           joined_at
         )
         VALUES ($1, $2, 'owner', 'active', $2, NOW())
         RETURNING id, created_at, joined_at`,
        [org.id, session.user.id],
      );
      const ownerMember = memberRes.rows[0]!;

      const extraSeatsRes = await client.query<{ extra_team_seats: number }>(
        `SELECT extra_team_seats FROM users WHERE id = $1 LIMIT 1`,
        [session.user.id],
      );
      const extraSeats = Math.max(
        0,
        Math.min(
          MAX_EXTRA_TEAM_SEATS,
          extraSeatsRes.rows[0]?.extra_team_seats ?? 0,
        ),
      );
      const ownerTier = normalizePlanTier(session.user.planTier);
      const seatAllowance = getEffectiveOrgSeatAllowance(ownerTier, extraSeats);

      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        ownerId: org.owner_id,
        ownerPlanTier: ownerTier,
        seatAllowance,
        usedSeats: 1,
        activeMemberCount: 1,
        myRole: "owner" as const,
        brandLogoUrl: null,
        brandAccentHex: null,
        portalEnabled: false,
        portalSlug: null,
        portalHeadline: null,
        portalDescription: null,
        createdAt: org.created_at.toISOString(),
        members: [
          {
            id: ownerMember.id,
            userId: session.user.id,
            email: session.user.email,
            role: "owner" as const,
            status: "active" as const,
            createdAt: ownerMember.created_at.toISOString(),
            joinedAt: ownerMember.joined_at.toISOString(),
          },
        ],
      };
    });

    return jsonNoStore({ organization: created }, 201);
  } catch (error) {
    if (error instanceof SlugConflictError) {
      return jsonNoStore(
        { error: "That organization slug is already taken." },
        409,
      );
    }
    throw error;
  }
}
