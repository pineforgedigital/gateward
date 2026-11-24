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
    status: string;
  }>(
    `UPDATE organization_members
     SET status = 'revoked'
     WHERE id = $1
       AND organization_id = $2
       AND user_id = $3
       AND status = 'pending'
     RETURNING id, organization_id, status`,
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
      status: row.status,
    },
  });
}
