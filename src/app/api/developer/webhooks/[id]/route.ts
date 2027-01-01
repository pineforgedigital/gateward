import { getCurrentSession } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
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
  const outcome = await withTransaction(async (client) => {
    const lookupRes = await client.query<{
      id: string;
      organization_id: string | null;
    }>(
      `SELECT w.id, w.organization_id
       FROM webhooks w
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
       FOR UPDATE OF w`,
      [id, session.user.id],
    );

    const target = lookupRes.rows[0];
    if (!target) {
      return { kind: "not_found" as const };
    }
    if (target.organization_id) {
      const mfaDenied = await assertOrgMemberMfa(
        session.user.id,
        target.organization_id,
        client,
      );
      if (mfaDenied) {
        return { kind: "mfa_denied" as const, response: mfaDenied };
      }
    }

    await client.query(`DELETE FROM webhooks WHERE id = $1`, [target.id]);

    await insertGovernanceAuditEvent(client, {
      scopeType: target.organization_id ? "org" : "user",
      scopeId: target.organization_id ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "webhook.deleted",
      targetId: target.id,
      metadata: {},
      ipHash,
    });

    return { kind: "deleted" as const, id: target.id };
  });

  if (outcome.kind === "not_found") {
    return jsonNoStore({ error: "Webhook not found." }, 404);
  }
  if (outcome.kind === "mfa_denied") {
    return outcome.response;
  }

  return jsonNoStore({
    id: outcome.id,
    deleted: true,
  });
}
