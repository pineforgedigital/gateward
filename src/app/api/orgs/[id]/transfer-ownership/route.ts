import { z } from "zod";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { orgIdSchema, type OrgMemberStatus, type OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const transferOwnershipSchema = z.object({
  target_member_id: z.string().uuid(),
});

class TransferOwnershipError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly response?: Response,
  ) {
    super(message);
  }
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
  if (session.authType !== "session") {
    return jsonNoStore(
      { error: "Organization ownership transfer requires an interactive browser session." },
      403,
    );
  }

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

  const parsed = transferOwnershipSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Target organization member is required.",
      },
      400,
    );
  }

  const { target_member_id } = parsed.data;
  const ipHash = hashClientIp(request);

  try {
    const result = await withTransaction(async (client) => {
      const orgRes = await client.query<{ id: string; owner_id: string }>(
        `SELECT id, owner_id
         FROM organizations
         WHERE id = $1
         FOR UPDATE`,
        [orgId],
      );
      if (!orgRes.rows[0]) {
        throw new TransferOwnershipError(404, "Organization not found.");
      }

      const actorRes = await client.query<{
        id: string;
        role: OrgRole;
        status: OrgMemberStatus;
      }>(
        `SELECT id, role, status
         FROM organization_members
         WHERE organization_id = $1
           AND user_id = $2
         LIMIT 1
         FOR UPDATE`,
        [orgId, session.user.id],
      );
      const actor = actorRes.rows[0];
      if (!actor || actor.status !== "active" || actor.role !== "owner") {
        throw new TransferOwnershipError(
          403,
          "Only an active organization owner can transfer ownership.",
        );
      }

      const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId, client);
      if (mfaDenied) {
        throw new TransferOwnershipError(403, "ORG_MFA_REQUIRED", mfaDenied);
      }

      const targetRes = await client.query<{
        id: string;
        user_id: string;
        role: OrgRole;
        status: OrgMemberStatus;
      }>(
        `SELECT id, user_id, role, status
         FROM organization_members
         WHERE id = $1
           AND organization_id = $2
         LIMIT 1
         FOR UPDATE`,
        [target_member_id, orgId],
      );
      const target = targetRes.rows[0];
      if (!target || target.status !== "active") {
        throw new TransferOwnershipError(
          404,
          "Target member must be an active member of this organization.",
        );
      }

      if (target.user_id === session.user.id) {
        throw new TransferOwnershipError(
          400,
          "Select another active teammate to transfer ownership to.",
        );
      }

      await client.query(
        `UPDATE organization_members
         SET role = 'owner'
         WHERE id = $1`,
        [target.id],
      );

      await client.query(
        `UPDATE organization_members
         SET role = 'admin'
         WHERE id = $1`,
        [actor.id],
      );

      await client.query(
        `UPDATE organizations
         SET owner_id = $2
         WHERE id = $1`,
        [orgId, target.user_id],
      );

      await insertGovernanceAuditEvent(client, {
        scopeType: "org",
        scopeId: orgId,
        actorUserId: session.user.id,
        eventType: "org.ownership_transferred",
        targetId: target.id,
        metadata: {
          from_user_id: session.user.id,
          to_user_id: target.user_id,
          previous_owner_new_role: "admin",
        },
        ipHash,
      });

      return {
        organizationId: orgId,
        newOwnerUserId: target.user_id,
        previousOwnerRole: "admin" as const,
      };
    });

    return jsonNoStore({
      ok: true,
      organization_id: result.organizationId,
      new_owner_user_id: result.newOwnerUserId,
      previous_owner_role: result.previousOwnerRole,
    });
  } catch (err) {
    if (err instanceof TransferOwnershipError) {
      if (err.response) {
        return err.response;
      }
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
