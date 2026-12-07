import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
  resolveScopedTargetOrgId,
} from "@/lib/auth/context";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  checkMatterCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { createMatterSchema, type MatterListItem } from "@/lib/matters/validation";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import { jsonNoStore } from "@/lib/transfers/responses";
import { enqueueWebhookEvent } from "@/lib/webhooks/outbox";

export const dynamic = "force-dynamic";

interface MatterQueryRow {
  id: string;
  creator_user_id: string;
  organization_id: string | null;
  organization_name: string | null;
  status: "active" | "closed" | "burned";
  encrypted_matter_meta: Buffer;
  burned_at: Date | null;
  created_at: Date;
  updated_at: Date;
  env_recipient_key_version: number | null;
  env_ephemeral_public_key: Buffer | null;
  env_wrapped_matter_key: Buffer | null;
  transfer_count: number;
  dropbox_count: number;
  room_count: number;
}

class CreateMatterError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;
  const userId = auth.user.id;

  const res = await query<MatterQueryRow>(
    `SELECT
       m.id,
       m.creator_user_id,
       m.organization_id,
       o.name AS organization_name,
       m.status,
       m.encrypted_matter_meta,
       m.burned_at,
       m.created_at,
       m.updated_at,
       mke.recipient_key_version AS env_recipient_key_version,
       mke.ephemeral_public_key AS env_ephemeral_public_key,
       mke.wrapped_matter_key AS env_wrapped_matter_key,
       (
         SELECT COUNT(*)::int
         FROM transfers t
         WHERE t.matter_id = m.id
            OR t.dropbox_id IN (SELECT d2.id FROM dropboxes d2 WHERE d2.matter_id = m.id)
       ) AS transfer_count,
       (SELECT COUNT(*)::int FROM dropboxes d WHERE d.matter_id = m.id) AS dropbox_count,
       (SELECT COUNT(*)::int FROM exchange_rooms er WHERE er.matter_id = m.id) AS room_count
     FROM matters m
     LEFT JOIN organizations o ON o.id = m.organization_id
     LEFT JOIN matter_key_envelopes mke
       ON mke.matter_id = m.id
      AND mke.recipient_user_id = $1
     WHERE (
         (m.creator_user_id = $1 AND m.organization_id IS NULL)
         OR (
           m.organization_id IS NOT NULL
           AND EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = m.organization_id
               AND om.user_id = $1
               AND om.status = 'active'
           )
         )
       )
       AND ($2::uuid IS NULL OR m.organization_id = $2)
     ORDER BY m.created_at DESC
     LIMIT 100`,
    [userId, auth.apiKeyOrganizationId],
  );

  const matters: MatterListItem[] = res.rows.map((row) => ({
    id: row.id,
    creator_user_id: row.creator_user_id,
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    status: row.status,
    encrypted_matter_meta:
      row.encrypted_matter_meta.byteLength > 0
        ? encodeBase64Url(new Uint8Array(row.encrypted_matter_meta))
        : null,
    burned_at: row.burned_at ? row.burned_at.toISOString() : null,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    key_envelope:
      row.env_ephemeral_public_key && row.env_wrapped_matter_key
        ? {
          recipient_key_version: row.env_recipient_key_version ?? 1,
          ephemeral_public_key: encodeBase64Url(
            new Uint8Array(row.env_ephemeral_public_key),
          ),
          wrapped_matter_key: encodeBase64Url(
            new Uint8Array(row.env_wrapped_matter_key),
          ),
        }
        : null,
    counts: {
      transfers: row.transfer_count,
      dropboxes: row.dropbox_count,
      rooms: row.room_count,
    },
  }));

  return jsonNoStore({ matters });
}

export async function POST(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;
  const userId = auth.user.id;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = createMatterSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid matter parameters.",
      },
      400,
    );
  }

  const {
    matter_id,
    organization_id: requestedOrgId,
    encrypted_matter_meta,
    recipient_envelopes,
  } = parsed.data;
  const organization_id = resolveScopedTargetOrgId(auth, requestedOrgId);
  const scopeDenied = assertApiKeyOrgAccess(auth, organization_id);
  if (scopeDenied) return scopeDenied;
  const mfaDenied = await assertOrgMemberMfa(userId, organization_id);
  if (mfaDenied) return mfaDenied;

  const activeCountRes = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM matters
     WHERE creator_user_id = $1
       AND status = 'active'`,
    [userId],
  );
  const violation = checkMatterCreateEntitlement(
    auth.user.planTier,
    activeCountRes.rows[0]?.count ?? 0,
  );
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  const metaBuf = Buffer.from(decodeBase64Url(encrypted_matter_meta));
  const ipHash = hashClientIp(request);

  try {
    const created = await withTransaction(async (client) => {
      let orgName: string | null = null;
      const allowedUsers = new Map<string, number>();

      if (organization_id) {
        const orgRes = await client.query<{ name: string }>(
          `SELECT o.name
           FROM organizations o
           JOIN organization_members om ON om.organization_id = o.id
           WHERE o.id = $1
             AND om.user_id = $2
             AND om.status = 'active'
           LIMIT 1`,
          [organization_id, userId],
        );
        const orgRow = orgRes.rows[0];
        if (!orgRow) {
          throw new CreateMatterError(
            403,
            "Active organization membership is required to create a team matter.",
          );
        }
        orgName = orgRow.name;

        const memRes = await client.query<{
          user_id: string;
          key_version: number;
        }>(
          `SELECT
             om.user_id,
             COALESCE(
               (
                 SELECT uk.version
                 FROM user_keys uk
                 WHERE uk.user_id = om.user_id AND uk.status = 'active'
                 LIMIT 1
               ),
               1
             )::int AS key_version
           FROM organization_members om
           WHERE om.organization_id = $1
             AND om.status = 'active'`,
          [organization_id],
        );
        for (const r of memRes.rows) {
          allowedUsers.set(r.user_id, r.key_version);
        }

        if (!recipient_envelopes) {
          throw new CreateMatterError(
            400,
            "Organization matters require X25519 recipient_envelopes.",
          );
        }
        for (const env of recipient_envelopes) {
          if (!allowedUsers.has(env.user_id)) {
            throw new CreateMatterError(
              400,
              `Recipient ${env.user_id} is not an active member of this organization.`,
            );
          }
        }
        if (!recipient_envelopes.some((e) => e.user_id === userId)) {
          throw new CreateMatterError(
            400,
            "Creator must be included in recipient_envelopes.",
          );
        }
      }

      const insertedRes = await client.query<{
        id: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO matters (
           id,
           creator_user_id,
           organization_id,
           status,
           encrypted_matter_meta
         )
         VALUES ($1, $2, $3, 'active', $4)
         RETURNING id, created_at, updated_at`,
        [matter_id, userId, organization_id, metaBuf],
      );
      const inserted = insertedRes.rows[0]!;

      let callerEnvelope: MatterListItem["key_envelope"] = null;
      if (organization_id && recipient_envelopes) {
        for (const env of recipient_envelopes) {
          const version =
            env.recipient_key_version ?? allowedUsers.get(env.user_id) ?? 1;
          await client.query(
            `INSERT INTO matter_key_envelopes (
               matter_id,
               recipient_user_id,
               recipient_key_version,
               ephemeral_public_key,
               wrapped_matter_key
             )
             VALUES ($1, $2, $3, $4, $5)`,
            [
              matter_id,
              env.user_id,
              version,
              Buffer.from(decodeBase64Url(env.ephemeral_public_key)),
              Buffer.from(decodeBase64Url(env.wrapped_matter_key)),
            ],
          );
          if (env.user_id === userId) {
            callerEnvelope = {
              recipient_key_version: version,
              ephemeral_public_key: env.ephemeral_public_key,
              wrapped_matter_key: env.wrapped_matter_key,
            };
          }
        }
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: organization_id ? "org" : "user",
        scopeId: organization_id ?? userId,
        actorUserId: userId,
        eventType: "matter.created",
        targetId: matter_id,
        metadata: {
          scope: organization_id ? "organization" : "personal",
          recipient_count: recipient_envelopes?.length ?? 1,
        },
        ipHash,
      });

      await enqueueWebhookEvent(client, {
        userId: organization_id ? null : userId,
        organizationId: organization_id,
        eventType: "matter.created",
        data: {
          matter_id,
          organization_id,
          creator_user_id: userId,
        },
      });

      const matter: MatterListItem = {
        id: inserted.id,
        creator_user_id: userId,
        organization_id,
        organization_name: orgName,
        status: "active",
        encrypted_matter_meta,
        burned_at: null,
        created_at: inserted.created_at.toISOString(),
        updated_at: inserted.updated_at.toISOString(),
        key_envelope: callerEnvelope,
        counts: { transfers: 0, dropboxes: 0, rooms: 0 },
      };

      return matter;
    });

    return jsonNoStore({ matter: created }, 201);
  } catch (err) {
    if (err instanceof CreateMatterError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "23505"
    ) {
      return jsonNoStore({ error: "Duplicate matter identifier." }, 409);
    }
    throw err;
  }
}
