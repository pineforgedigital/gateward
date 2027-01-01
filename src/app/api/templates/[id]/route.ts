import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { hashClientIp } from "@/lib/security/ip-hash";
import {
  createTemplateSchema,
  templateIdSchema,
  updateTemplateSchema,
} from "@/lib/templates/validation";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

async function authorizeTemplateMutation(templateId: string, userId: string) {
  const res = await query<{
    id: string;
    creator_user_id: string;
    organization_id: string | null;
    name: string;
    category: string;
    target_kind: string;
    default_ttl_seconds: number;
    require_pin: boolean;
    burn_after_view: boolean;
    require_attestation: boolean;
    required_attestation_count: number;
    watermark_preview: boolean;
    max_downloads: number | null;
    max_submissions: number | null;
    quorum_threshold: number | null;
    intake_schema_json: unknown;
    checklist_slots_json: unknown;
  }>(
    `SELECT
       id,
       creator_user_id,
       organization_id,
       name,
       category,
       target_kind,
       default_ttl_seconds,
       require_pin,
       burn_after_view,
       require_attestation,
       required_attestation_count,
       watermark_preview,
       max_downloads,
       max_submissions,
       quorum_threshold,
       intake_schema_json,
       checklist_slots_json
     FROM request_templates
     WHERE id = $1
     LIMIT 1`,
    [templateId],
  );
  const row = res.rows[0];
  if (!row) {
    return { ok: false as const, status: 404, error: "Template not found." };
  }

  if (row.organization_id === null) {
    if (row.creator_user_id !== userId) {
      return { ok: false as const, status: 403, error: "Access denied." };
    }
    return { ok: true as const, row };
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
  if (
    !role ||
    (row.creator_user_id !== userId && role !== "owner" && role !== "admin")
  ) {
    return { ok: false as const, status: 403, error: "Access denied." };
  }
  const mfaDenied = await assertOrgMemberMfa(userId, row.organization_id);
  if (mfaDenied) {
    return { ok: false as const, status: 403, error: "ORG_MFA_REQUIRED", response: mfaDenied };
  }
  return { ok: true as const, row };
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
  if (!templateIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid template identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateTemplateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid template update." },
      400,
    );
  }

  const authz = await authorizeTemplateMutation(id, userId);
  if (!authz.ok) {
    if ("response" in authz && authz.response) return authz.response;
    return jsonNoStore({ error: authz.error }, authz.status);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    authz.row.organization_id,
  );
  if (scopeDenied) return scopeDenied;

  const d = parsed.data;
  const existing = authz.row;
  const mergedCheck = createTemplateSchema.safeParse({
    organization_id: existing.organization_id,
    name: d.name ?? existing.name,
    category: d.category ?? existing.category,
    target_kind: existing.target_kind,
    default_ttl_seconds: d.default_ttl_seconds ?? existing.default_ttl_seconds,
    require_pin: d.require_pin ?? existing.require_pin,
    burn_after_view: d.burn_after_view ?? existing.burn_after_view,
    require_attestation:
      existing.target_kind === "transfer"
        ? (d.require_attestation ?? existing.require_attestation)
        : false,
    required_attestation_count:
      existing.target_kind === "transfer"
        ? (d.required_attestation_count ?? existing.required_attestation_count)
        : 1,
    watermark_preview:
      existing.target_kind === "transfer"
        ? (d.watermark_preview ?? existing.watermark_preview)
        : false,
    max_downloads:
      d.max_downloads !== undefined ? d.max_downloads : existing.max_downloads,
    max_submissions:
      d.max_submissions !== undefined
        ? d.max_submissions
        : existing.max_submissions,
    quorum_threshold:
      d.quorum_threshold !== undefined
        ? d.quorum_threshold
        : existing.quorum_threshold,
    intake_schema:
      d.intake_schema !== undefined
        ? (d.intake_schema ?? [])
        : (Array.isArray(existing.intake_schema_json)
            ? existing.intake_schema_json
            : []),
    checklist_slots:
      existing.target_kind === "dropbox"
        ? d.checklist_slots !== undefined
          ? (d.checklist_slots ?? [])
          : (Array.isArray(existing.checklist_slots_json)
              ? existing.checklist_slots_json
              : [])
        : [],
  });
  if (!mergedCheck.success) {
    return jsonNoStore(
      {
        error:
          mergedCheck.error.issues[0]?.message ??
          "Invalid template configuration after applying update.",
      },
      400,
    );
  }

  const sets: string[] = ["updated_at = NOW()"];
  const values: unknown[] = [id];

  if (d.name !== undefined) {
    values.push(d.name);
    sets.push(`name = $${values.length}`);
  }
  if (d.category !== undefined) {
    values.push(d.category);
    sets.push(`category = $${values.length}`);
  }
  if (d.default_ttl_seconds !== undefined) {
    values.push(d.default_ttl_seconds);
    sets.push(`default_ttl_seconds = $${values.length}`);
  }
  if (d.require_pin !== undefined) {
    values.push(d.require_pin);
    sets.push(`require_pin = $${values.length}`);
  }
  if (d.burn_after_view !== undefined) {
    values.push(d.burn_after_view);
    sets.push(`burn_after_view = $${values.length}`);
  }
  if (d.require_attestation !== undefined) {
    values.push(authz.row.target_kind === "transfer" ? d.require_attestation : false);
    sets.push(`require_attestation = $${values.length}`);
  }
  if (d.required_attestation_count !== undefined) {
    values.push(
      authz.row.target_kind === "transfer" ? d.required_attestation_count : 1,
    );
    sets.push(`required_attestation_count = $${values.length}`);
  }
  if (d.watermark_preview !== undefined) {
    values.push(authz.row.target_kind === "transfer" ? d.watermark_preview : false);
    sets.push(`watermark_preview = $${values.length}`);
  }
  if (d.max_downloads !== undefined) {
    values.push(d.max_downloads);
    sets.push(`max_downloads = $${values.length}`);
  }
  if (d.max_submissions !== undefined) {
    values.push(d.max_submissions);
    sets.push(`max_submissions = $${values.length}`);
  }
  if (d.quorum_threshold !== undefined) {
    values.push(d.quorum_threshold);
    sets.push(`quorum_threshold = $${values.length}`);
  }
  if (d.intake_schema !== undefined) {
    values.push(
      d.intake_schema && d.intake_schema.length > 0
        ? JSON.stringify(d.intake_schema)
        : null,
    );
    sets.push(`intake_schema_json = $${values.length}::jsonb`);
  }
  if (d.checklist_slots !== undefined) {
    values.push(
      authz.row.target_kind === "dropbox" &&
        d.checklist_slots &&
        d.checklist_slots.length > 0
        ? JSON.stringify(d.checklist_slots)
        : null,
    );
    sets.push(`checklist_slots_json = $${values.length}::jsonb`);
  }

  const res = await query<{ updated_at: Date }>(
    `UPDATE request_templates
     SET ${sets.join(", ")}
     WHERE id = $1
     RETURNING updated_at`,
    values,
  );

  return jsonNoStore({
    ok: true,
    id,
    updated_at:
      res.rows[0]?.updated_at.toISOString() ?? new Date().toISOString(),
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
  if (!templateIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid template identifier." }, 400);
  }

  const authz = await authorizeTemplateMutation(id, userId);
  if (!authz.ok) {
    if ("response" in authz && authz.response) return authz.response;
    return jsonNoStore({ error: authz.error }, authz.status);
  }
  const scopeDenied = assertApiKeyOrgAccess(
    authResult.auth,
    authz.row.organization_id,
  );
  if (scopeDenied) return scopeDenied;

  const ipHash = hashClientIp(request);
  await withTransaction(async (client) => {
    await client.query(`DELETE FROM request_templates WHERE id = $1`, [id]);
    await insertGovernanceAuditEvent(client, {
      scopeType: authz.row.organization_id ? "org" : "user",
      scopeId: authz.row.organization_id ?? authz.row.creator_user_id,
      actorUserId: userId,
      eventType: "template.deleted",
      targetId: id,
      metadata: { target_kind: authz.row.target_kind },
      ipHash,
    });
  });

  return jsonNoStore({ ok: true, id });
}
