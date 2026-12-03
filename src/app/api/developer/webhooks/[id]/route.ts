import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";
import { webhookIdSchema } from "@/lib/webhooks/validation";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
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

  const ipHash = hashClientIp(request);
  const deleted = await withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      organization_id: string | null;
    }>(
      `DELETE FROM webhooks w
       WHERE w.id = $1
         AND (
           (w.organization_id IS NULL AND w.user_id = $2)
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
       RETURNING w.id, w.organization_id`,
      [id, session.user.id],
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: row.organization_id ? "org" : "user",
      scopeId: row.organization_id ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "webhook.deleted",
      targetId: row.id,
      metadata: {},
      ipHash,
    });

    return row;
  });

  if (!deleted) {
    return jsonNoStore({ error: "Webhook not found." }, 404);
  }

  return jsonNoStore({
    id: deleted.id,
    deleted: true,
  });
}
