import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { decodeBase64Url, encodeBase64Url } from "@/lib/crypto";
import { query, withTransaction } from "@/lib/db";
import { matterIdSchema, updateMatterSchema } from "@/lib/matters/validation";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface MatterDetailRow {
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
}

async function authorizeMatterAccess(
  matterId: string,
  userId: string,
  requireAdminForOrg = false,
): Promise<
  | { ok: true; row: MatterDetailRow; orgRole: string | null }
  | { ok: false; status: 403 | 404; error: string; response?: Response }
> {
  const res = await query<MatterDetailRow>(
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
       mke.wrapped_matter_key AS env_wrapped_matter_key
     FROM matters m
     LEFT JOIN organizations o ON o.id = m.organization_id
     LEFT JOIN matter_key_envelopes mke
       ON mke.matter_id = m.id
      AND mke.recipient_user_id = $2
     WHERE m.id = $1
     LIMIT 1`,
    [matterId, userId],
  );
  const row = res.rows[0];
  if (!row) {
    return { ok: false, status: 404, error: "Matter not found." };
  }

  if (row.organization_id === null) {
    if (row.creator_user_id !== userId) {
      return { ok: false, status: 403, error: "Access denied." };
    }
    return { ok: true, row, orgRole: null };
  }

  const memRes = await query<{ role: string }>(
    `SELECT role
     FROM organization_members
     WHERE organization_id = $1
       AND user_id = $2
       AND status = 'active'
     LIMIT 1`,
    [row.organization_id, userId],
  );
  const role = memRes.rows[0]?.role ?? null;
  if (!role) {
    return { ok: false, status: 403, error: "Access denied." };
  }
  if (
    requireAdminForOrg &&
    row.creator_user_id !== userId &&
    role !== "owner" &&
    role !== "admin"
  ) {
    return {
      ok: false,
      status: 403,
      error: "Only the creator or an organization owner/admin may modify or delete this matter.",
    };
  }
  const mfaDenied = await assertOrgMemberMfa(userId, row.organization_id);
  if (mfaDenied) {
    return { ok: false, status: 403, error: "ORG_MFA_REQUIRED", response: mfaDenied };
  }
  return { ok: true, row, orgRole: role };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const userId = authResult.auth.user.id;

  const { id } = await context.params;
  if (!matterIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid matter identifier." }, 400);
  }

  const authz = await authorizeMatterAccess(id, userId, true);
  if (!authz.ok) {
    if (authz.response) return authz.response;
    return jsonNoStore({ error: authz.error }, authz.status);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    authz.row.organization_id,
  );
  if (scopeDenied) return scopeDenied;
  const row = authz.row;

  const [transfersRes, dropboxesRes, roomsRes] = await Promise.all([
    query<{
      id: string;
      direction: string;
      delivery_mode: string;
      status: string;
      total_size_bytes: string;
      burn_after_view: boolean;
      download_count: number;
      expires_at: Date;
      created_at: Date;
    }>(
      `SELECT
         t.id,
         t.direction,
         t.delivery_mode,
         t.status,
         t.total_size_bytes,
         t.burn_after_view,
         t.download_count,
         t.expires_at,
         t.created_at
       FROM transfers t
       WHERE t.matter_id = $1
          OR t.dropbox_id IN (SELECT d.id FROM dropboxes d WHERE d.matter_id = $1)
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [id],
    ),
    query<{
      id: string;
      title: string;
      status: string;
      submission_count: number;
      max_submissions: number;
      expires_at: Date;
      created_at: Date;
    }>(
      `SELECT
         id,
         title,
         status,
         submission_count,
         max_submissions,
         expires_at,
         created_at
       FROM dropboxes
       WHERE matter_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [id],
    ),
    query<{
      id: string;
      status: string;
      used_bytes: string;
      max_total_bytes: string;
      pin_required: boolean;
      expires_at: Date;
      created_at: Date;
    }>(
      `SELECT
         id,
         status,
         used_bytes,
         max_total_bytes,
         pin_required,
         expires_at,
         created_at
       FROM exchange_rooms
       WHERE matter_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [id],
    ),
  ]);

  return jsonNoStore({
    matter: {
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
        transfers: transfersRes.rows.length,
        dropboxes: dropboxesRes.rows.length,
        rooms: roomsRes.rows.length,
      },
    },
    transfers: transfersRes.rows.map((t) => ({
      id: t.id,
      direction: t.direction,
      delivery_mode: t.delivery_mode,
      status: t.status,
      total_size_bytes: Number(t.total_size_bytes),
      burn_after_view: t.burn_after_view,
      download_count: t.download_count,
      expires_at: t.expires_at.toISOString(),
      created_at: t.created_at.toISOString(),
    })),
    dropboxes: dropboxesRes.rows.map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      submission_count: d.submission_count,
      max_submissions: d.max_submissions,
      expires_at: d.expires_at.toISOString(),
      created_at: d.created_at.toISOString(),
    })),
    rooms: roomsRes.rows.map((r) => ({
      id: r.id,
      status: r.status,
      used_bytes: Number(r.used_bytes),
      max_total_bytes: Number(r.max_total_bytes),
      pin_required: r.pin_required,
      expires_at: r.expires_at.toISOString(),
      created_at: r.created_at.toISOString(),
    })),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const userId = authResult.auth.user.id;

  const { id } = await context.params;
  if (!matterIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid matter identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateMatterSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid matter update." },
      400,
    );
  }

  const authz = await authorizeMatterAccess(id, userId, true);
  if (!authz.ok) {
    if (authz.response) return authz.response;
    return jsonNoStore({ error: authz.error }, authz.status);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    authz.row.organization_id,
  );
  if (scopeDenied) return scopeDenied;

  const updated = await withTransaction(async (client) => {
    const lockRes = await client.query<{ status: string }>(
      `SELECT status FROM matters WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const cur = lockRes.rows[0];
    if (!cur || cur.status === "burned") {
      return null;
    }

    const sets: string[] = ["updated_at = NOW()"];
    const values: unknown[] = [id];
    if (parsed.data.encrypted_matter_meta !== undefined) {
      values.push(Buffer.from(decodeBase64Url(parsed.data.encrypted_matter_meta)));
      sets.push(`encrypted_matter_meta = $${values.length}`);
    }
    if (parsed.data.status !== undefined) {
      values.push(parsed.data.status);
      sets.push(`status = $${values.length}`);
    }

    const res = await client.query<{ status: string; updated_at: Date }>(
      `UPDATE matters
       SET ${sets.join(", ")}
       WHERE id = $1
       RETURNING status, updated_at`,
      values,
    );
    return res.rows[0] ?? null;
  });

  if (!updated) {
    return jsonNoStore(
      { error: "Burned matters cannot be modified." },
      409,
    );
  }

  return jsonNoStore({
    ok: true,
    id,
    status: updated.status,
    updated_at: updated.updated_at.toISOString(),
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:write");
  if (!authResult.ok) {
    return authResult.response;
  }
  const userId = authResult.auth.user.id;

  const { id } = await context.params;
  if (!matterIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid matter identifier." }, 400);
  }

  const authz = await authorizeMatterAccess(id, userId, true);
  if (!authz.ok) {
    if (authz.response) return authz.response;
    return jsonNoStore({ error: authz.error }, authz.status);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    authz.row.organization_id,
  );
  if (scopeDenied) return scopeDenied;

  await query(`DELETE FROM matters WHERE id = $1`, [id]);
  return jsonNoStore({ ok: true, id });
}
