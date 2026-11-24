import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";
import { webhookIdSchema } from "@/lib/webhooks/validation";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const { id } = await context.params;
  if (!webhookIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid webhook identifier." }, 400);
  }

  const res = await query<{ id: string }>(
    `DELETE FROM webhooks w
     WHERE w.id = $1
       AND (
         w.user_id = $2
         OR (
           w.organization_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = w.organization_id
               AND om.user_id = $2
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
       )
     RETURNING w.id`,
    [id, session.user.id],
  );

  const deleted = res.rows[0];
  if (!deleted) {
    return jsonNoStore({ error: "Webhook not found." }, 404);
  }

  return jsonNoStore({
    id: deleted.id,
    deleted: true,
  });
}
