import { randomUUID } from "node:crypto";
import { getCurrentSession } from "@/lib/auth/session";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { assertSafeWebhookTarget } from "@/lib/security/ssrf";
import { jsonNoStore } from "@/lib/transfers/responses";
import {
  encryptWebhookSecret,
  generateWebhookSigningSecret,
} from "@/lib/webhooks/secret-crypto";
import {
  createWebhookSchema,
  MAX_ACTIVE_WEBHOOKS_PER_USER,
  type WebhookEventType,
} from "@/lib/webhooks/validation";

export const dynamic = "force-dynamic";

interface WebhookListRow {
  id: string;
  organization_id: string | null;
  organization_name: string | null;
  url: string;
  events: WebhookEventType[];
  active: boolean;
  created_at: Date;
  disabled_at: Date | null;
}

function serializeWebhookRow(row: WebhookListRow) {
  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    url: row.url,
    events: row.events,
    active: row.active,
    createdAt: row.created_at.toISOString(),
    disabledAt: row.disabled_at ? row.disabled_at.toISOString() : null,
  };
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const res = await query<WebhookListRow>(
    `SELECT
       w.id,
       w.organization_id,
       o.name AS organization_name,
       w.url,
       w.events,
       w.active,
       w.created_at,
       w.disabled_at
     FROM webhooks w
     LEFT JOIN organizations o ON o.id = w.organization_id
     WHERE (
         (w.organization_id IS NULL AND w.user_id = $1)
         OR (
           w.organization_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = w.organization_id
               AND om.user_id = $1
               AND om.status = 'active'
               AND om.role IN ('owner', 'admin')
           )
         )
       )
     ORDER BY w.created_at DESC
     LIMIT 100`,
    [session.user.id],
  );

  return jsonNoStore({
    webhooks: res.rows.map(serializeWebhookRow),
  });
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.developerManage,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createWebhookSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid webhook parameters.",
      },
      400,
    );
  }

  const { url, events, organization_id } = parsed.data;
  const ssrfCheck = await assertSafeWebhookTarget(url);
  if (!ssrfCheck.ok || !ssrfCheck.normalizedUrl) {
    return jsonNoStore(
      { error: ssrfCheck.error ?? "Webhook URL blocked by SSRF guard." },
      400,
    );
  }

  const orgId = organization_id ?? null;
  let organizationName: string | null = null;

  if (orgId) {
    const membership = await query<{ name: string; role: string }>(
      `SELECT o.name, om.role
       FROM organization_members om
       JOIN organizations o ON o.id = om.organization_id
       WHERE om.organization_id = $1
         AND om.user_id = $2
         AND om.status = 'active'
         AND om.role IN ('owner', 'admin')
       LIMIT 1`,
      [orgId, session.user.id],
    );
    const orgRow = membership.rows[0];
    if (!orgRow) {
      return jsonNoStore(
        {
          error:
            "Active organization owner or admin membership is required for org webhooks.",
        },
        403,
      );
    }
    organizationName = orgRow.name;
    const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId);
    if (mfaDenied) return mfaDenied;
  }

  const webhookId = randomUUID();
  const signingSecret = generateWebhookSigningSecret();
  const secretCiphertext = Buffer.from(
    await encryptWebhookSecret(webhookId, signingSecret),
  );
  const ipHash = hashClientIp(request);

  const row = await withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('gateward:user-webhooks:' || $1, 0))`,
      [session.user.id],
    );
    const countRes = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM webhooks
       WHERE user_id = $1
         AND active = TRUE`,
      [session.user.id],
    );
    if ((countRes.rows[0]?.count ?? 0) >= MAX_ACTIVE_WEBHOOKS_PER_USER) {
      return null;
    }

    const inserted = await client.query<{
      id: string;
      organization_id: string | null;
      url: string;
      events: WebhookEventType[];
      active: boolean;
      created_at: Date;
      disabled_at: Date | null;
    }>(
      `INSERT INTO webhooks (
         id,
         user_id,
         organization_id,
         url,
         events,
         secret_ciphertext,
         active
       )
       VALUES ($1, $2, $3, $4, $5::text[], $6, TRUE)
       RETURNING id, organization_id, url, events, active, created_at, disabled_at`,
      [
        webhookId,
        session.user.id,
        orgId,
        ssrfCheck.normalizedUrl!,
        events,
        secretCiphertext,
      ],
    );

    const created = inserted.rows[0];
    if (!created) {
      return null;
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: orgId ? "org" : "user",
      scopeId: orgId ?? session.user.id,
      actorUserId: session.user.id,
      eventType: "webhook.created",
      targetId: created.id,
      metadata: {
        event_count: created.events.length,
      },
      ipHash,
    });

    return created;
  });

  if (!row) {
    return jsonNoStore(
      {
        error: `Active webhook limit reached (${MAX_ACTIVE_WEBHOOKS_PER_USER}). Delete unused webhooks first.`,
      },
      400,
    );
  }

  return jsonNoStore(
    {
      webhook: serializeWebhookRow({
        ...row,
        organization_name: organizationName,
      }),
      signing_secret: signingSecret,
    },
    201,
  );
}
