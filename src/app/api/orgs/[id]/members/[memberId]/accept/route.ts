import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { orgIdSchema } from "@/lib/orgs/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; memberId: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id: orgId, memberId } = await context.params;
  if (
    !orgIdSchema.safeParse(orgId).success ||
    !orgIdSchema.safeParse(memberId).success
  ) {
    return jsonNoStore({ error: "Invalid membership identifier." }, 400);
  }

  const ipHash = hashClientIp(request);
  const row = await withTransaction(async (client) => {
    const updated = await client.query<{
      id: string;
      organization_id: string;
      role: string;
      status: string;
      joined_at: Date;
    }>(
      `UPDATE organization_members
       SET status = 'active',
           joined_at = NOW()
       WHERE id = $1
         AND organization_id = $2
         AND user_id = $3
         AND status = 'pending'
       RETURNING id, organization_id, role, status, joined_at`,
      [memberId, orgId, session.user.id],
    );

    const accepted = updated.rows[0];
    if (!accepted) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "org",
      scopeId: orgId,
      actorUserId: session.user.id,
      eventType: "member.accepted",
      targetId: accepted.id,
      metadata: {
        role: accepted.role,
        user_id: session.user.id,
      },
      ipHash,
    });

    return accepted;
  });

  if (!row) {
    return jsonNoStore({ error: "Pending invitation not found." }, 404);
  }

  return jsonNoStore({
    member: {
      id: row.id,
      organizationId: row.organization_id,
      role: row.role,
      status: row.status,
      joinedAt: row.joined_at.toISOString(),
    },
  });
}
