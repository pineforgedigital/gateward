import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { canManageMembers } from "@/lib/orgs/rbac";
import {
  orgIdSchema,
  type OrgMemberStatus,
  type OrgRole,
} from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

class InviteRevokeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; inviteId: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.orgMemberInvite,
  );
  if (limited) return limited;

  const { id: orgId, inviteId } = await context.params;
  if (
    !orgIdSchema.safeParse(orgId).success ||
    !orgIdSchema.safeParse(inviteId).success
  ) {
    return jsonNoStore({ error: "Invalid invitation identifier." }, 400);
  }

  const scopeDenied = assertApiKeyOrgAccess(session, orgId);
  if (scopeDenied) return scopeDenied;
  const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId);
  if (mfaDenied) return mfaDenied;

  try {
    const revoked = await withTransaction(async (client) => {
      const actorRes = await client.query<{
        role: OrgRole;
        status: OrgMemberStatus;
      }>(
        `SELECT role, status
         FROM organization_members
         WHERE organization_id = $1
           AND user_id = $2
         LIMIT 1`,
        [orgId, session.user.id],
      );
      const actor = actorRes.rows[0];
      if (!actor || actor.status !== "active" || !canManageMembers(actor.role)) {
        throw new InviteRevokeError(
          403,
          "Only active organization owners or admins can revoke invitations.",
        );
      }

      const updateRes = await client.query<{
        id: string;
        role: "admin" | "member";
      }>(
        `UPDATE organization_email_invites
         SET status = 'revoked'
         WHERE id = $1
           AND organization_id = $2
           AND status = 'pending'
         RETURNING id, role`,
        [inviteId, orgId],
      );
      const row = updateRes.rows[0];
      if (!row) {
        throw new InviteRevokeError(404, "Pending invitation not found.");
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: session.user.id,
        eventType: "member.invite_revoked",
        targetId: row.id,
        metadata: {
          role: row.role,
        },
        ipHash: hashClientIp(request),
      });

      return row;
    });

    return jsonNoStore({
      revoked: true,
      invite_id: revoked.id,
    });
  } catch (error) {
    if (error instanceof InviteRevokeError) {
      return jsonNoStore({ error: error.message }, error.status);
    }
    throw error;
  }
}
