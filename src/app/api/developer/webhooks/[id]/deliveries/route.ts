import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { jsonNoStore } from "@/lib/transfers/responses";
import { webhookIdSchema } from "@/lib/webhooks/validation";

export const dynamic = "force-dynamic";

interface DeliveryRow {
  id: string;
  webhook_id: string;
  event_type: string;
  payload_json: unknown;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  attempt_count: number;
  next_attempt_at: Date;
  last_status_code: number | null;
  last_error: string | null;
  created_at: Date;
  delivered_at: Date | null;
}

export async function GET(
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

  const ownership = await query<{ id: string; organization_id: string | null }>(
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
     LIMIT 1`,
    [id, session.user.id],
  );

  const ownedWebhook = ownership.rows[0];
  if (!ownedWebhook) {
    return jsonNoStore({ error: "Webhook not found." }, 404);
  }
  if (ownedWebhook.organization_id) {
    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      ownedWebhook.organization_id,
    );
    if (mfaDenied) return mfaDenied;
  }

  const deliveries = await query<DeliveryRow>(
    `SELECT
       id,
       webhook_id,
       event_type,
       payload_json,
       status,
       attempt_count,
       next_attempt_at,
       last_status_code,
       last_error,
       created_at,
       delivered_at
     FROM webhook_deliveries
     WHERE webhook_id = $1
     ORDER BY created_at DESC
     LIMIT 50`,
    [id],
  );

  return jsonNoStore({
    deliveries: deliveries.rows.map((row) => ({
      id: row.id,
      webhookId: row.webhook_id,
      eventType: row.event_type,
      payload: row.payload_json,
      status: row.status,
      attemptCount: row.attempt_count,
      nextAttemptAt: row.next_attempt_at.toISOString(),
      lastStatusCode: row.last_status_code,
      lastError: row.last_error,
      createdAt: row.created_at.toISOString(),
      deliveredAt: row.delivered_at ? row.delivered_at.toISOString() : null,
    })),
  });
}
