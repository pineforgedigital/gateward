import { z } from "zod";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { canManageTeamDropbox } from "@/lib/orgs/rbac";
import type { OrgRole } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

const portalListingSchema = z.object({
  listed_on_portal: z.boolean(),
});

interface DropboxPortalRow {
  id: string;
  owner_id: string;
  organization_id: string | null;
  listed_on_portal: boolean;
  member_role: OrgRole | null;
  member_status: string | null;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const writesPaused = await enforceWorkspaceWritesOpen(request);
  if (writesPaused) return writesPaused;

  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid dropbox identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = portalListingSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: "Invalid listed_on_portal boolean payload." },
      400,
    );
  }

  const ipHash = hashClientIp(request);

  const outcome = await withTransaction(async (client) => {
    const lookupRes = await client.query<DropboxPortalRow>(
      `SELECT
         d.id,
         d.owner_id,
         d.organization_id,
         d.listed_on_portal,
         om.role AS member_role,
         om.status AS member_status
       FROM dropboxes d
       LEFT JOIN organization_members om
         ON om.organization_id = d.organization_id
        AND om.user_id = $2
       WHERE d.id = $1
       LIMIT 1`,
      [id, session.user.id],
    );

    const row = lookupRes.rows[0];
    const hasAccess = row
      ? row.organization_id
        ? row.member_status === "active"
        : row.owner_id === session.user.id
      : false;
    if (!row || !hasAccess) {
      return {
        kind: "response" as const,
        response: jsonNoStore({ error: "Dropbox not found." }, 404),
      };
    }

    const scopeDenied = assertApiKeyOrgAccess(session, row.organization_id);
    if (scopeDenied) {
      return { kind: "response" as const, response: scopeDenied };
    }

    if (!row.organization_id) {
      return {
        kind: "response" as const,
        response: jsonNoStore(
          {
            error:
              "Only organization dropboxes can be listed on a public Firm Portal.",
          },
          400,
        ),
      };
    }

    if (!row.member_role || !canManageTeamDropbox(row.member_role)) {
      return {
        kind: "response" as const,
        response: jsonNoStore(
          {
            error:
              "Only organization owners or admins can change Firm Portal listing visibility.",
          },
          403,
        ),
      };
    }

    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      row.organization_id,
      client,
    );
    if (mfaDenied) {
      return { kind: "response" as const, response: mfaDenied };
    }

    const updatedRes = await client.query<{
      id: string;
      listed_on_portal: boolean;
    }>(
      `UPDATE dropboxes
       SET listed_on_portal = $2
       WHERE id = $1
       RETURNING id, listed_on_portal`,
      [id, parsed.data.listed_on_portal],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "org",
      scopeId: row.organization_id,
      actorUserId: session.user.id,
      eventType: "portal.updated",
      targetId: id,
      metadata: {
        dropbox_id: id,
        listed_on_portal: parsed.data.listed_on_portal,
      },
      ipHash,
    });

    return {
      kind: "ok" as const,
      id: updatedRes.rows[0]!.id,
      listed_on_portal: updatedRes.rows[0]!.listed_on_portal,
    };
  });

  if (outcome.kind === "response") {
    return outcome.response;
  }

  return jsonNoStore({
    id: outcome.id,
    listed_on_portal: outcome.listed_on_portal,
  });
}
