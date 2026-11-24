import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { WebhookEventType } from "@/lib/webhooks/validation";

export interface EnqueueWebhookParams {
  readonly userId?: string | null;
  readonly organizationId?: string | null;
  readonly eventType: WebhookEventType;
  readonly data: Readonly<Record<string, string | number | boolean | null>>;
}

interface SubscribedWebhookRow {
  id: string;
}

/**
 * Enqueues strictly zero-knowledge webhook deliveries inside the caller's transaction
 * for matching personal or organization-scoped webhook subscriptions.
 */
export async function enqueueWebhookEvent(
  client: PoolClient,
  params: EnqueueWebhookParams,
): Promise<number> {
  const { userId = null, organizationId = null, eventType, data } = params;
  if (!userId && !organizationId) {
    return 0;
  }

  let subscribers: SubscribedWebhookRow[];
  if (organizationId && userId) {
    const res = await client.query<SubscribedWebhookRow>(
      `SELECT id
       FROM webhooks
       WHERE active = TRUE
         AND $1 = ANY(events)
         AND (
           organization_id = $2
           OR (organization_id IS NULL AND user_id = $3)
         )`,
      [eventType, organizationId, userId],
    );
    subscribers = res.rows;
  } else if (organizationId) {
    const res = await client.query<SubscribedWebhookRow>(
      `SELECT id
       FROM webhooks
       WHERE active = TRUE
         AND $1 = ANY(events)
         AND organization_id = $2`,
      [eventType, organizationId],
    );
    subscribers = res.rows;
  } else {
    const res = await client.query<SubscribedWebhookRow>(
      `SELECT id
       FROM webhooks
       WHERE active = TRUE
         AND $1 = ANY(events)
         AND organization_id IS NULL
         AND user_id = $2`,
      [eventType, userId],
    );
    subscribers = res.rows;
  }

  if (subscribers.length === 0) {
    return 0;
  }

  const occurredAt = new Date().toISOString();
  for (const sub of subscribers) {
    const deliveryId = randomUUID();
    const payload = {
      id: deliveryId,
      event: eventType,
      occurred_at: occurredAt,
      data,
    };
    await client.query(
      `INSERT INTO webhook_deliveries (
         id,
         webhook_id,
         event_type,
         payload_json,
         status
       )
       VALUES ($1, $2, $3, $4::jsonb, 'pending')`,
      [deliveryId, sub.id, eventType, JSON.stringify(payload)],
    );
  }

  return subscribers.length;
}
