import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { validateMemberMutation } from "@/lib/orgs/rbac";
import {
  orgIdSchema,
  type OrgMemberStatus,
  type OrgRole,
  updateOrgMemberSchema,
} from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

class MemberMutationError extends Error {
  readonly status: number;
  readonly response?: Response;

  constructor(status: number, message: string, response?: Response) {
    super(message);
    this.status = status;
    this.response = response;
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; memberId: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "orgs:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id: orgId, memberId } = await context.params;
  if (
    !orgIdSchema.safeParse(orgId).success ||
    !orgIdSchema.safeParse(memberId).success
  ) {
    return jsonNoStore({ error: "Invalid membership identifier." }, 400);
  }
  const scopeDenied = assertApiKeyOrgAccess(session, orgId);
  if (scopeDenied) return scopeDenied;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateOrgMemberSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid member update parameters.",
      },
      400,
    );
  }

  try {
    const updatedMember = await withTransaction(async (client) => {
      const orgRes = await client.query<{ id: string; owner_id: string }>(
        `SELECT id, owner_id
         FROM organizations
         WHERE id = $1
         FOR UPDATE`,
        [orgId],
      );
      const org = orgRes.rows[0];
      if (!org) {
        throw new MemberMutationError(404, "Organization not found.");
      }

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
      if (!actor || actor.status !== "active") {
        throw new MemberMutationError(
          403,
          "Active organization membership required.",
        );
      }

      const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId, client);
      if (mfaDenied) {
        throw new MemberMutationError(403, "ORG_MFA_REQUIRED", mfaDenied);
      }

      const targetRes = await client.query<{
        id: string;
        user_id: string;
        email: string;
        role: OrgRole;
        status: OrgMemberStatus;
        created_at: Date;
        joined_at: Date | null;
      }>(
        `SELECT
           om.id,
           om.user_id,
           u.email,
           om.role,
           om.status,
           om.created_at,
           om.joined_at
         FROM organization_members om
         JOIN users u ON u.id = om.user_id
         WHERE om.id = $1
           AND om.organization_id = $2
         LIMIT 1`,
        [memberId, orgId],
      );
      const target = targetRes.rows[0];
      if (!target) {
        throw new MemberMutationError(404, "Organization member not found.");
      }

      if (target.status === "revoked") {
        throw new MemberMutationError(
          409,
          "Revoked members cannot be modified directly. Send a new invitation instead.",
        );
      }

      const ownerCountRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM organization_members
         WHERE organization_id = $1
           AND role = 'owner'
           AND status = 'active'`,
        [orgId],
      );
      const activeOwnerCount = ownerCountRes.rows[0]?.count ?? 0;

      const decision = validateMemberMutation({
        actorRole: actor.role,
        targetCurrentRole: target.role,
        targetCurrentStatus: target.status,
        nextRole: parsed.data.role,
        nextStatus: parsed.data.status,
        activeOwnerCount,
      });
      if (!decision.ok) {
        throw new MemberMutationError(decision.status, decision.error);
      }

      const nextRole = parsed.data.role ?? target.role;
      const nextStatus = parsed.data.status ?? target.status;

      const updateRes = await client.query<{
        id: string;
        user_id: string;
        role: OrgRole;
        status: OrgMemberStatus;
        created_at: Date;
        joined_at: Date | null;
      }>(
        `UPDATE organization_members
         SET role = $2,
             status = $3
         WHERE id = $1
         RETURNING id, user_id, role, status, created_at, joined_at`,
        [target.id, nextRole, nextStatus],
      );
      const saved = updateRes.rows[0]!;

      // Transfer organizations.owner_id if the former primary owner stepped down/revoked.
      if (
        org.owner_id === target.user_id &&
        (saved.status !== "active" || saved.role !== "owner")
      ) {
        const successorRes = await client.query<{ user_id: string }>(
          `SELECT user_id
           FROM organization_members
           WHERE organization_id = $1
             AND role = 'owner'
             AND status = 'active'
           ORDER BY created_at ASC
           LIMIT 1`,
          [orgId],
        );
        const successor = successorRes.rows[0];
        if (successor) {
          await client.query(
            `UPDATE organizations SET owner_id = $2 WHERE id = $1`,
            [orgId, successor.user_id],
          );
        }
      }

      const ipHash = hashClientIp(request);

      if (saved.status === "revoked") {
        await enqueueWebhookEvent(client, {
          organizationId: orgId,
          eventType: "org.member_revoked",
          data: {
            organization_id: orgId,
            member_id: saved.id,
            user_id: saved.user_id,
            revoked_by: session.user.id,
          },
        });
        await insertGovernanceAuditEvent(client, {
          scopeType: "org",
          scopeId: orgId,
          actorUserId: session.user.id,
          eventType: "member.revoked",
          targetId: saved.id,
          metadata: {
            target_user_id: saved.user_id,
            prior_role: target.role,
          },
          ipHash,
        });
      }

      if (saved.role !== target.role) {
        await insertGovernanceAuditEvent(client, {
          scopeType: "org",
          scopeId: orgId,
          actorUserId: session.user.id,
          eventType: "member.role_changed",
          targetId: saved.id,
          metadata: {
            target_user_id: saved.user_id,
            from_role: target.role,
            to_role: saved.role,
          },
          ipHash,
        });
      }

      return {
        id: saved.id,
        userId: saved.user_id,
        email: target.email,
        role: saved.role,
        status: saved.status,
        createdAt: saved.created_at.toISOString(),
        joinedAt: saved.joined_at ? saved.joined_at.toISOString() : null,
      };
    });

    return jsonNoStore({ member: updatedMember });
  } catch (error) {
    if (error instanceof MemberMutationError) {
      if (error.response) {
        return error.response;
      }
      return jsonNoStore({ error: error.message }, error.status);
    }
    throw error;
  }
}
