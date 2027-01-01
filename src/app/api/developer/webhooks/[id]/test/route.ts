import { NextRequest } from "next/server";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";
import { decryptWebhookSecret } from "@/lib/webhooks/secret-crypto";
import { deliverWebhookTestEvent } from "@/lib/webhooks/test-delivery";
import { webhookIdSchema } from "@/lib/webhooks/validation";

export const dynamic = "force-dynamic";

interface WebhookTestRow {
  id: string;
  organization_id: string | null;
  url: string;
  secret_ciphertext: Buffer;
  active: boolean;
}

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Unauthorized" }, 401);
  }

  const rateLimitResponse = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.webhookTest,
  );
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const { id } = await context.params;
  const parsed = webhookIdSchema.safeParse(id);
  if (!parsed.success) {
    return jsonNoStore({ error: "Invalid webhook ID" }, 400);
  }

  const res = await query<WebhookTestRow>(
    `SELECT w.id, w.organization_id, w.url, w.secret_ciphertext, w.active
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
       )`,
    [parsed.data, session.user.id],
  );

  const webhook = res.rows[0];
  if (!webhook) {
    return jsonNoStore({ error: "Webhook not found" }, 404);
  }
  if (webhook.organization_id) {
    const mfaDenied = await assertOrgMemberMfa(
      session.user.id,
      webhook.organization_id,
    );
    if (mfaDenied) return mfaDenied;
  }

  if (!webhook.active) {
    return jsonNoStore({ error: "Webhook is disabled" }, 409);
  }

  const signingSecret = await decryptWebhookSecret(
    webhook.id,
    new Uint8Array(webhook.secret_ciphertext),
  );
  const result = await deliverWebhookTestEvent({
    webhookId: webhook.id,
    targetUrl: webhook.url,
    signingSecret,
  });

  const status = result.delivered ? "delivered" : "dead_letter";
  const deliveredAt = result.delivered ? new Date().toISOString() : null;

  const insertRes = await query<{ id: string; created_at: Date }>(
    `INSERT INTO webhook_deliveries (
       webhook_id, event_type, payload_json, status, attempt_count,
       next_attempt_at, last_status_code, last_error, delivered_at
     )
     VALUES ($1, $2, $3::jsonb, $4, 1, NOW(), $5, $6, $7)
     RETURNING id, created_at`,
    [
      webhook.id,
      result.payload.event,
      JSON.stringify(result.payload),
      status,
      result.statusCode,
      result.error,
      deliveredAt,
    ],
  );

  const row = insertRes.rows[0];

  return jsonNoStore(
    {
      deliveryRecordId: row?.id ?? null,
      createdAt: row?.created_at
        ? row.created_at.toISOString()
        : result.payload.occurred_at,
      delivered: result.delivered,
      status,
      deliveryId: result.deliveryId,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      error: result.error,
      responseSnippet: result.responseSnippet,
      headers: result.headers,
      payload: result.payload,
    },
    result.delivered ? 200 : 502,
  );
}
