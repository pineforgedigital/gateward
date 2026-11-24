import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { orgIdSchema } from "@/lib/orgs/validation";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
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

  const updated = await query<{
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

  const row = updated.rows[0];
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
