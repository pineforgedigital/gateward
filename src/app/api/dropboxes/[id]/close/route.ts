import { resolveAuthContext } from "@/lib/auth/context";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "dropboxes:manage");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid dropbox identifier." }, 400);
  }

  const ipHash = hashClientIp(request);
  const row = await withTransaction(async (client) => {
    const result = await client.query<{
      id: string;
      status: string;
      organization_id: string | null;
    }>(
      `UPDATE dropboxes d
       SET status = 'closed',
           reminder_email = NULL,
           reminder_scrubbed_at = CASE
             WHEN d.reminder_email IS NOT NULL THEN COALESCE(d.reminder_scrubbed_at, NOW())
             ELSE d.reminder_scrubbed_at
           END
       WHERE d.id = $1
         AND ($3::uuid IS NULL OR d.organization_id = $3)
         AND (
           (d.organization_id IS NULL AND d.owner_id = $2)
           OR (
             d.organization_id IS NOT NULL
             AND EXISTS (
               SELECT 1
               FROM organization_members om
               WHERE om.organization_id = d.organization_id
                 AND om.user_id = $2
                 AND om.status = 'active'
                 AND om.role IN ('owner', 'admin')
             )
           )
         )
       RETURNING d.id, d.status, d.organization_id`,
      [id, session.user.id, session.apiKeyOrganizationId],
    );

    const closed = result.rows[0];
    if (!closed) {
      return null;
    }

    await client.query(
      `UPDATE dropbox_reminder_schedules
       SET status = 'cancelled',
           cancelled_at = COALESCE(cancelled_at, NOW())
       WHERE dropbox_id = $1
         AND status = 'pending'`,
      [closed.id],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: closed.organization_id ? "org" : "user",
      scopeId: closed.organization_id ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "dropbox.closed",
      targetId: closed.id,
      metadata: {},
      ipHash,
    });

    return closed;
  });

  if (!row) {
    return jsonNoStore({ error: "Dropbox not found." }, 404);
  }

  return jsonNoStore({
    id: row.id,
    status: row.status,
  });
}
