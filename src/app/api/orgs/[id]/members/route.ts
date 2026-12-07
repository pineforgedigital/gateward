import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { generateOpaqueToken, hashOpaqueToken } from "@/lib/auth/tokens";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { renderOrgInviteEmail } from "@/lib/email/templates";
import {
  checkOrgSeatEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { canManageMembers } from "@/lib/orgs/rbac";
import {
  inviteOrgMemberSchema,
  orgIdSchema,
  type OrgMemberStatus,
  type OrgRole,
} from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface OrgLockRow {
  id: string;
  name: string;
  brand_accent_hex: string | null;
  owner_plan_tier: string;
  owner_plan_override_tier: string | null;
  owner_plan_override_expires_at: Date | null;
  owner_extra_team_seats?: number;
}

class InviteRouteError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

class EntitlementError extends Error {
  readonly response: Response;

  constructor(response: Response) {
    super("Entitlement error");
    this.response = response;
  }
}

function resolveAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const ipHash = hashClientIp(request);
  const actorCtx = {
    userId: session.user.id,
    email: session.user.email,
    emailVerifiedAt: session.user.emailVerifiedAt,
  };

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.orgMemberInvite,
  );
  if (limited) {
    void emitSentinelSignal({
      signalType: "rate_limit.hit",
      severity: "low",
      routeKey: "POST /api/orgs/[id]/members",
      statusCode: 429,
      ruleKey: "transfer.velocity_spike",
      ipHash,
      actor: actorCtx,
      targetType: "user",
      targetId: session.user.id,
    }).catch(() => undefined);
    return limited;
  }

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

  const parsed = inviteOrgMemberSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid member invite payload.",
      },
      400,
    );
  }

  const { email: targetEmail, role: invitedRole } = parsed.data;

  try {
    const result = await withTransaction(async (client) => {
      const orgRes = await client.query<OrgLockRow>(
        `SELECT
           o.id,
           o.name,
           o.brand_accent_hex,
           owner_u.plan_tier AS owner_plan_tier,
           owner_u.plan_override_tier AS owner_plan_override_tier,
           owner_u.plan_override_expires_at AS owner_plan_override_expires_at,
           owner_u.extra_team_seats AS owner_extra_team_seats
         FROM organizations o
         JOIN users owner_u ON owner_u.id = o.owner_id
         WHERE o.id = $1
         FOR UPDATE OF o`,
        [orgId],
      );
      const org = orgRes.rows[0];
      if (!org) {
        throw new InviteRouteError(404, "Organization not found.");
      }

      const actorRes = await client.query<{ role: OrgRole; status: OrgMemberStatus }>(
        `SELECT role, status
         FROM organization_members
         WHERE organization_id = $1
           AND user_id = $2
         LIMIT 1`,
        [orgId, session.user.id],
      );
      const actor = actorRes.rows[0];
      if (!actor || actor.status !== "active" || !canManageMembers(actor.role)) {
        throw new InviteRouteError(
          403,
          "Only active organization owners or admins can invite members.",
        );
      }

      const seatsRes = await client.query<{ count: number }>(
        `SELECT (
           (
             SELECT COUNT(*)::int
             FROM organization_members
             WHERE organization_id = $1
               AND status IN ('active', 'pending')
           ) + (
             SELECT COUNT(*)::int
             FROM organization_email_invites
             WHERE organization_id = $1
               AND status = 'pending'
               AND expires_at > NOW()
           )
         )::int AS count`,
        [orgId],
      );
      const seatCount = seatsRes.rows[0]?.count ?? 0;
      const violation = checkOrgSeatEntitlement(
        resolveEffectivePlanTier(
          org.owner_plan_tier,
          org.owner_plan_override_tier,
          org.owner_plan_override_expires_at,
        ),
        seatCount,
        org.owner_extra_team_seats ?? 0,
      );
      if (violation) {
        throw new EntitlementError(planUpgradeRequiredResponse(violation));
      }

      const targetUserRes = await client.query<{ id: string; email: string }>(
        `SELECT id, email
         FROM users
         WHERE email = $1
         LIMIT 1`,
        [targetEmail],
      );
      const targetUser = targetUserRes.rows[0];
      if (!targetUser) {
        const existingPendingEmailRes = await client.query<{ id: string }>(
          `SELECT id
           FROM organization_email_invites
           WHERE organization_id = $1
             AND email = $2
             AND status = 'pending'
             AND expires_at > NOW()
           LIMIT 1`,
          [orgId, targetEmail],
        );
        if (existingPendingEmailRes.rows[0]) {
          throw new InviteRouteError(
            409,
            "An active email invitation is already pending for this address.",
          );
        }

        await client.query(
          `UPDATE organization_email_invites
           SET status = 'expired'
           WHERE organization_id = $1
             AND email = $2
             AND status = 'pending'
             AND expires_at <= NOW()`,
          [orgId, targetEmail],
        );

        const rawToken = generateOpaqueToken();
        const tokenHash = hashOpaqueToken(rawToken);
        const insertedEmailInvite = await client.query<{
          id: string;
          email: string;
          role: "admin" | "member";
          expires_at: Date;
          created_at: Date;
        }>(
          `INSERT INTO organization_email_invites (
             organization_id,
             email,
             role,
             token_hash,
             invited_by,
             status,
             expires_at
           )
           VALUES ($1, $2, $3, $4, $5, 'pending', NOW() + INTERVAL '14 days')
           RETURNING id, email, role, expires_at, created_at`,
          [orgId, targetEmail, invitedRole, tokenHash, session.user.id],
        );
        const savedEmailInvite = insertedEmailInvite.rows[0]!;

        await insertGovernanceAuditEvent(client, {
          scopeType: "org",
          scopeId: orgId,
          actorUserId: session.user.id,
          eventType: "member.invited",
          targetId: savedEmailInvite.id,
          metadata: {
            role: invitedRole,
            pending_signup: true,
          },
          ipHash: hashClientIp(request),
        });

        return {
          kind: "email_signup" as const,
          orgName: org.name,
          brandAccentHex: org.brand_accent_hex,
          rawToken,
          emailInvite: {
            id: savedEmailInvite.id,
            email: savedEmailInvite.email,
            role: savedEmailInvite.role,
            status: "pending" as const,
            expiresAt: savedEmailInvite.expires_at.toISOString(),
            createdAt: savedEmailInvite.created_at.toISOString(),
          },
        };
      }

      const existingRes = await client.query<{
        id: string;
        status: OrgMemberStatus;
      }>(
        `SELECT id, status
         FROM organization_members
         WHERE organization_id = $1
           AND user_id = $2
         LIMIT 1`,
        [orgId, targetUser.id],
      );
      const existing = existingRes.rows[0];

      let savedMember: {
        id: string;
        created_at: Date;
      };

      if (existing) {
        if (existing.status !== "revoked") {
          throw new InviteRouteError(
            409,
            "User already has an active membership or pending invitation.",
          );
        }
        const reactivated = await client.query<{ id: string; created_at: Date }>(
          `UPDATE organization_members
           SET role = $2,
               status = 'pending',
               invited_by = $3,
               created_at = NOW(),
               joined_at = NULL
           WHERE id = $1
           RETURNING id, created_at`,
          [existing.id, invitedRole, session.user.id],
        );
        savedMember = reactivated.rows[0]!;
      } else {
        const inserted = await client.query<{ id: string; created_at: Date }>(
          `INSERT INTO organization_members (
             organization_id,
             user_id,
             role,
             status,
             invited_by
           )
           VALUES ($1, $2, $3, 'pending', $4)
           RETURNING id, created_at`,
          [orgId, targetUser.id, invitedRole, session.user.id],
        );
        savedMember = inserted.rows[0]!;
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: session.user.id,
        eventType: "member.invited",
        targetId: savedMember.id,
        metadata: {
          invited_user_id: targetUser.id,
          role: invitedRole,
          reactivated: Boolean(existing),
        },
        ipHash: hashClientIp(request),
      });

      return {
        kind: "existing_user" as const,
        orgName: org.name,
        brandAccentHex: org.brand_accent_hex,
        member: {
          id: savedMember.id,
          userId: targetUser.id,
          email: targetUser.email,
          role: invitedRole,
          status: "pending" as const,
          createdAt: savedMember.created_at.toISOString(),
          joinedAt: null,
        },
      };
    });

    if (result.kind === "email_signup") {
      const origin = resolveAppOrigin(request);
      const signupInviteUrl = `${origin}/signup?orgInvite=${encodeURIComponent(result.rawToken)}&email=${encodeURIComponent(result.emailInvite.email)}`;
      await sendEmailWithRetryFallback(
        renderOrgInviteEmail({
          to: result.emailInvite.email,
          organizationName: result.orgName,
          inviterEmail: session.user.email,
          role: result.emailInvite.role,
          teamUrl: signupInviteUrl,
          brandAccentHex: result.brandAccentHex,
          isNewUserInvite: true,
        }),
      ).catch(() => undefined);

      return jsonNoStore(
        {
          invite_kind: "email_signup",
          email_invite: result.emailInvite,
        },
        201,
      );
    }

    const teamUrl = `${resolveAppOrigin(request)}/app/team`;
    await sendEmailWithRetryFallback(
      renderOrgInviteEmail({
        to: result.member.email,
        organizationName: result.orgName,
        inviterEmail: session.user.email,
        role: result.member.role,
        teamUrl,
        brandAccentHex: result.brandAccentHex,
      }),
    ).catch(() => undefined);

    return jsonNoStore(
      {
        invite_kind: "existing_user",
        member: result.member,
      },
      201,
    );
  } catch (error) {
    if (error instanceof EntitlementError) {
      void emitSentinelSignal({
        signalType: "quota.exceeded",
        severity: "low",
        routeKey: "POST /api/orgs/[id]/members",
        statusCode: error.response.status,
        ruleKey: "quota.storage_burst",
        ipHash,
        orgId,
        actor: actorCtx,
        targetType: "user",
        targetId: session.user.id,
      }).catch(() => undefined);
      return error.response;
    }
    if (error instanceof InviteRouteError) {
      return jsonNoStore({ error: error.message }, error.status);
    }
    throw error;
  }
}
