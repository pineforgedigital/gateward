import { randomUUID } from "node:crypto";
import {
  type ApiKeyScope,
  createApiKeySchema,
  generateApiKey,
  MAX_ACTIVE_API_KEYS_PER_USER,
} from "@/lib/auth/api-keys";
import { getCurrentSession } from "@/lib/auth/session";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface ApiKeyListRow {
  id: string;
  organization_id: string | null;
  organization_name: string | null;
  name: string;
  key_prefix: string;
  scopes: ApiKeyScope[];
  expires_at: Date | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

function serializeApiKeyRow(row: ApiKeyListRow) {
  return {
    id: row.id,
    organizationId: row.organization_id,
    organizationName: row.organization_name,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: row.scopes,
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const res = await query<ApiKeyListRow>(
    `SELECT
       ak.id,
       ak.organization_id,
       o.name AS organization_name,
       ak.name,
       ak.key_prefix,
       ak.scopes,
       ak.expires_at,
       ak.last_used_at,
       ak.revoked_at,
       ak.created_at
     FROM api_keys ak
     LEFT JOIN organizations o ON o.id = ak.organization_id
     WHERE ak.user_id = $1
     ORDER BY ak.created_at DESC
     LIMIT 100`,
    [session.user.id],
  );

  return jsonNoStore({
    keys: res.rows.map(serializeApiKeyRow),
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

  const parsed = createApiKeySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid API key parameters.",
      },
      400,
    );
  }

  const { name, scopes, organization_id, expires_in_days } = parsed.data;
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
            "Active organization owner or admin membership is required for org-scoped keys.",
        },
        403,
      );
    }
    organizationName = orgRow.name;
    const mfaDenied = await assertOrgMemberMfa(session.user.id, orgId);
    if (mfaDenied) return mfaDenied;
  }

  const keyId = randomUUID();
  const generated = generateApiKey();
  const expiresAt =
    expires_in_days !== undefined && expires_in_days !== null
      ? new Date(Date.now() + expires_in_days * 86_400_000)
      : null;
  const ipHash = hashClientIp(request);

  const row = await withTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('gateward:user-api-keys:' || $1, 0))`,
      [session.user.id],
    );
    const countRes = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM api_keys
       WHERE user_id = $1
         AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())`,
      [session.user.id],
    );
    if ((countRes.rows[0]?.count ?? 0) >= MAX_ACTIVE_API_KEYS_PER_USER) {
      return null;
    }

    const inserted = await client.query<{
      id: string;
      organization_id: string | null;
      name: string;
      key_prefix: string;
      scopes: ApiKeyScope[];
      expires_at: Date | null;
      last_used_at: Date | null;
      revoked_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO api_keys (
         id,
         user_id,
         organization_id,
         name,
         key_prefix,
         key_hash,
         scopes,
         expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8)
       RETURNING id, organization_id, name, key_prefix, scopes, expires_at, last_used_at, revoked_at, created_at`,
      [
        keyId,
        session.user.id,
        orgId,
        name,
        generated.keyPrefix,
        generated.keyHash,
        scopes,
        expiresAt,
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
      eventType: "apikey.created",
      targetId: created.id,
      metadata: {
        key_prefix: created.key_prefix,
        scope_count: created.scopes.length,
      },
      ipHash,
    });

    return created;
  });

  if (!row) {
    return jsonNoStore(
      {
        error: `Active API key limit reached (${MAX_ACTIVE_API_KEYS_PER_USER}). Revoke unused keys first.`,
      },
      400,
    );
  }

  return jsonNoStore(
    {
      api_key: serializeApiKeyRow({
        ...row,
        organization_name: organizationName,
      }),
      token: generated.token,
    },
    201,
  );
}
