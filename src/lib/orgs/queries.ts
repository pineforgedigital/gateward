import { query } from "@/lib/db";
import {
  getEffectiveOrgSeatAllowance,
  MAX_EXTRA_TEAM_SEATS,
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";
import type {
  ActiveOrgOption,
  OrganizationSummary,
  OrgMemberItem,
  OrgMemberStatus,
  OrgPendingEmailInviteItem,
  OrgRole,
  PendingOrgInviteItem,
} from "@/lib/orgs/validation";
import { sanitizeStoredBranding } from "@/lib/settings/branding";

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  owner_extra_team_seats: number;
  my_role: OrgRole;
  require_member_mfa: boolean;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
  portal_enabled: boolean;
  portal_slug: string | null;
  portal_headline: string | null;
  portal_description: string | null;
  created_at: Date;
}

interface PendingEmailInviteRow {
  id: string;
  organization_id: string;
  email: string;
  role: "admin" | "member";
  expires_at: Date;
  created_at: Date;
}

interface OrgDropboxStatsRow {
  organization_id: string;
  active_count: number;
  max_quorum_threshold: number | null;
}

interface MemberRow {
  id: string;
  organization_id: string;
  user_id: string;
  email: string;
  role: OrgRole;
  status: OrgMemberStatus;
  mfa_compliant: boolean;
  created_at: Date;
  joined_at: Date | null;
}

interface PendingInviteRow {
  member_id: string;
  organization_id: string;
  organization_name: string;
  organization_slug: string;
  role: OrgRole;
  invited_by_email: string | null;
  created_at: Date;
}

interface ActiveOrgRow {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  active_member_count: number;
}

export interface UserOrganizationsWorkspace {
  organizations: OrganizationSummary[];
  pendingInvites: PendingOrgInviteItem[];
}

/**
 * Loads all active organizations (with rosters and seat metrics) and pending invitations
 * for the authenticated user.
 */
export async function loadUserOrganizationsWorkspace(
  userId: string,
): Promise<UserOrganizationsWorkspace> {
  const [orgsRes, pendingRes] = await Promise.all([
    query<OrgRow>(
      `SELECT
         o.id,
         o.name,
         o.slug,
         o.owner_id,
         owner_u.plan_tier AS owner_plan_tier,
         owner_u.plan_override_tier AS owner_plan_override_tier,
         owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
         owner_u.extra_team_seats AS owner_extra_team_seats,
         om.role AS my_role,
         COALESCE(op.require_member_mfa, FALSE) AS require_member_mfa,
         o.brand_logo_url,
         o.brand_accent_hex,
         o.portal_enabled,
         o.portal_slug,
         o.portal_headline,
         o.portal_description,
         o.created_at
       FROM organization_members om
       JOIN organizations o ON o.id = om.organization_id
       JOIN users owner_u ON owner_u.id = o.owner_id
       LEFT JOIN org_policies op ON op.organization_id = o.id
       WHERE om.user_id = $1
         AND om.status = 'active'
       ORDER BY o.created_at DESC`,
      [userId],
    ),
    query<PendingInviteRow>(
      `SELECT
         om.id AS member_id,
         om.organization_id,
         o.name AS organization_name,
         o.slug AS organization_slug,
         om.role,
         inv.email AS invited_by_email,
         om.created_at
       FROM organization_members om
       JOIN organizations o ON o.id = om.organization_id
       LEFT JOIN users inv ON inv.id = om.invited_by
       WHERE om.user_id = $1
         AND om.status = 'pending'
       ORDER BY om.created_at DESC`,
      [userId],
    ),
  ]);

  const orgIds = orgsRes.rows.map((o) => o.id);
  const membersByOrg = new Map<string, OrgMemberItem[]>();
  const emailInvitesByOrg = new Map<string, OrgPendingEmailInviteItem[]>();
  const dropboxStatsByOrg = new Map<
    string,
    { activeCount: number; maxQuorum: number | null }
  >();

  if (orgIds.length > 0) {
    const [membersRes, emailInvitesRes, dropboxStatsRes] = await Promise.all([
      query<MemberRow>(
        `SELECT
           om.id,
           om.organization_id,
           om.user_id,
           u.email,
           om.role,
           om.status,
           (
             EXISTS (
               SELECT 1
               FROM user_totp_mfa tm
               WHERE tm.user_id = om.user_id
                 AND tm.enabled_at IS NOT NULL
             )
             OR EXISTS (
               SELECT 1
               FROM passkeys pk
               WHERE pk.user_id = om.user_id
             )
           ) AS mfa_compliant,
           om.created_at,
           om.joined_at
         FROM organization_members om
         JOIN users u ON u.id = om.user_id
         WHERE om.organization_id = ANY($1::uuid[])
         ORDER BY
           CASE om.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
           om.created_at ASC`,
        [orgIds],
      ),
      query<PendingEmailInviteRow>(
        `SELECT
           id,
           organization_id,
           email,
           role,
           expires_at,
           created_at
         FROM organization_email_invites
         WHERE organization_id = ANY($1::uuid[])
           AND status = 'pending'
           AND expires_at > NOW()
         ORDER BY created_at DESC`,
        [orgIds],
      ),
      query<OrgDropboxStatsRow>(
        `SELECT
           organization_id,
           COUNT(*)::int AS active_count,
           MAX(quorum_threshold)::int AS max_quorum_threshold
         FROM dropboxes
         WHERE organization_id = ANY($1::uuid[])
           AND status IN ('active', 'paused')
           AND expires_at > NOW()
         GROUP BY organization_id`,
        [orgIds],
      ),
    ]);

    for (const row of membersRes.rows) {
      const list = membersByOrg.get(row.organization_id) ?? [];
      list.push({
        id: row.id,
        userId: row.user_id,
        email: row.email,
        role: row.role,
        status: row.status,
        mfaCompliant: row.mfa_compliant,
        createdAt: row.created_at.toISOString(),
        joinedAt: row.joined_at ? row.joined_at.toISOString() : null,
      });
      membersByOrg.set(row.organization_id, list);
    }

    for (const row of emailInvitesRes.rows) {
      const list = emailInvitesByOrg.get(row.organization_id) ?? [];
      list.push({
        id: row.id,
        email: row.email,
        role: row.role,
        status: "pending",
        expiresAt: row.expires_at.toISOString(),
        createdAt: row.created_at.toISOString(),
      });
      emailInvitesByOrg.set(row.organization_id, list);
    }

    for (const row of dropboxStatsRes.rows) {
      dropboxStatsByOrg.set(row.organization_id, {
        activeCount: row.active_count,
        maxQuorum: row.max_quorum_threshold,
      });
    }
  }

  const organizations: OrganizationSummary[] = orgsRes.rows.map((row) => {
    const members = membersByOrg.get(row.id) ?? [];
    const pendingEmailInvites = emailInvitesByOrg.get(row.id) ?? [];
    const dropboxStats = dropboxStatsByOrg.get(row.id);
    const ownerPlanTier: PlanTier = resolveEffectivePlanTier(
      row.owner_plan_tier,
      row.owner_plan_override_tier,
      row.owner_plan_override_expires_at,
    );
    const extraSeats =
      ownerPlanTier === "team"
        ? Math.max(
            0,
            Math.min(MAX_EXTRA_TEAM_SEATS, row.owner_extra_team_seats ?? 0),
          )
        : 0;
    const seatAllowance = getEffectiveOrgSeatAllowance(ownerPlanTier, extraSeats);
    const usedSeats =
      members.filter((m) => m.status === "active" || m.status === "pending")
        .length + pendingEmailInvites.length;
    const activeMemberCount = members.filter(
      (m) => m.status === "active",
    ).length;
    const branding = sanitizeStoredBranding({
      org_name: row.name,
      brand_logo_url: row.brand_logo_url,
      brand_accent_hex: row.brand_accent_hex,
    });

    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      ownerId: row.owner_id,
      ownerPlanTier,
      extraSeats,
      seatAllowance,
      usedSeats,
      activeMemberCount,
      activeTeamDropboxCount: dropboxStats?.activeCount ?? 0,
      quorumDropboxMaxThreshold: dropboxStats?.maxQuorum ?? null,
      myRole: row.my_role,
      requireMemberMfa: row.require_member_mfa,
      brandLogoUrl: branding.brandLogoUrl,
      brandAccentHex: branding.brandAccentHex,
      portalEnabled: row.portal_enabled,
      portalSlug: row.portal_slug,
      portalHeadline: row.portal_headline,
      portalDescription: row.portal_description,
      createdAt: row.created_at.toISOString(),
      members,
      pendingEmailInvites,
    };
  });

  const pendingInvites: PendingOrgInviteItem[] = pendingRes.rows.map((row) => ({
    memberId: row.member_id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    organizationSlug: row.organization_slug,
    role: row.role,
    invitedByEmail: row.invited_by_email,
    createdAt: row.created_at.toISOString(),
  }));

  return {
    organizations,
    pendingInvites,
  };
}

/**
 * Loads lightweight active organization summaries for the dropboxes creation scope selector.
 */
export async function loadUserActiveOrganizations(
  userId: string,
): Promise<ActiveOrgOption[]> {
  const res = await query<ActiveOrgRow>(
    `SELECT
       o.id,
       o.name,
       o.slug,
       om.role,
       owner_u.plan_tier AS owner_plan_tier,
       owner_u.plan_override_tier AS owner_plan_override_tier,
       owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
       (
         SELECT COUNT(*)::int
         FROM organization_members m2
         WHERE m2.organization_id = o.id
           AND m2.status = 'active'
       ) AS active_member_count
     FROM organization_members om
     JOIN organizations o ON o.id = om.organization_id
     JOIN users owner_u ON owner_u.id = o.owner_id
     WHERE om.user_id = $1
       AND om.status = 'active'
     ORDER BY o.created_at DESC`,
    [userId],
  );

  return res.rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    role: row.role,
    activeMemberCount: row.active_member_count,
    ownerPlanTier: resolveEffectivePlanTier(
      row.owner_plan_tier,
      row.owner_plan_override_tier,
      row.owner_plan_override_expires_at,
    ),
  }));
}
