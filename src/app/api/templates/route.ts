import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
  resolveScopedTargetOrgId,
} from "@/lib/auth/context";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  parseStoredChecklistSlots,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import {
  checkTemplateCreateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { hashClientIp } from "@/lib/security/ip-hash";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import {
  createTemplateSchema,
  type RequestTemplateItem,
  TEMPLATE_TARGET_KINDS,
  type TemplateCategory,
  type TemplateTargetKind,
} from "@/lib/templates/validation";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface TemplateRow {
  id: string;
  creator_user_id: string;
  organization_id: string | null;
  organization_name: string | null;
  name: string;
  category: TemplateCategory;
  target_kind: TemplateTargetKind;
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
  created_at: Date;
  updated_at: Date;
}

function serializeTemplate(row: TemplateRow): RequestTemplateItem {
  return {
    id: row.id,
    creator_user_id: row.creator_user_id,
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    name: row.name,
    category: row.category,
    target_kind: row.target_kind,
    default_ttl_seconds: row.default_ttl_seconds,
    require_pin: row.require_pin,
    burn_after_view: row.burn_after_view,
    require_attestation: row.require_attestation,
    required_attestation_count: row.required_attestation_count ?? 1,
    watermark_preview: row.watermark_preview,
    max_downloads: row.max_downloads,
    max_submissions: row.max_submissions,
    quorum_threshold: row.quorum_threshold,
    intake_schema: parseStoredIntakeSchema(row.intake_schema_json),
    checklist_slots: parseStoredChecklistSlots(row.checklist_slots_json),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "transfers:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const auth = authResult.auth;
  const userId = auth.user.id;

  const url = new URL(request.url);
  const rawKind = url.searchParams.get("kind");
  const filterKind =
    rawKind && (TEMPLATE_TARGET_KINDS as readonly string[]).includes(rawKind)
      ? (rawKind as TemplateTargetKind)
      : null;

  const res = await query<TemplateRow>(
    `SELECT
       rt.id,
       rt.creator_user_id,
       rt.organization_id,
       o.name AS organization_name,
       rt.name,
       rt.category,
       rt.target_kind,
       rt.default_ttl_seconds,
       rt.require_pin,
       rt.burn_after_view,
       rt.require_attestation,
       rt.required_attestation_count,
       rt.watermark_preview,
       rt.max_downloads,
       rt.max_submissions,
       rt.quorum_threshold,
       rt.intake_schema_json,
       rt.checklist_slots_json,
       rt.created_at,
       rt.updated_at
     FROM request_templates rt
     LEFT JOIN organizations o ON o.id = rt.organization_id
     WHERE (
       (rt.creator_user_id = $1 AND rt.organization_id IS NULL)
       OR (
         rt.organization_id IS NOT NULL
         AND EXISTS (
           SELECT 1
           FROM organization_members om
           WHERE om.organization_id = rt.organization_id
             AND om.user_id = $1
             AND om.status = 'active'
         )
       )
     )
       AND ($2::text IS NULL OR rt.target_kind = $2)
       AND ($3::uuid IS NULL OR rt.organization_id = $3)
     ORDER BY rt.created_at DESC
     LIMIT 100`,
    [userId, filterKind, auth.apiKeyOrganizationId],
  );

  return jsonNoStore({
    templates: res.rows.map(serializeTemplate),
  });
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

  const parsed = createTemplateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid template parameters.",
      },
      400,
    );
  }

  const {
    organization_id: requestedOrgId,
    name,
    category,
    target_kind,
    default_ttl_seconds,
    require_pin,
    burn_after_view,
    require_attestation,
    required_attestation_count,
    watermark_preview,
    max_downloads = null,
    max_submissions = null,
    quorum_threshold = null,
    intake_schema,
    checklist_slots,
  } = parsed.data;
  const organization_id = resolveScopedTargetOrgId(auth, requestedOrgId);
  const scopeDenied = assertApiKeyOrgAccess(auth, organization_id);
  if (scopeDenied) return scopeDenied;
  const mfaDenied = await assertOrgMemberMfa(userId, organization_id);
  if (mfaDenied) return mfaDenied;

  const countRes = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM request_templates
     WHERE creator_user_id = $1`,
    [userId],
  );
  const violation = checkTemplateCreateEntitlement(
    auth.user.planTier,
    countRes.rows[0]?.count ?? 0,
  );
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  let orgName: string | null = null;
  if (organization_id) {
    const orgRes = await query<{ name: string }>(
      `SELECT o.name
       FROM organizations o
       JOIN organization_members om ON om.organization_id = o.id
       WHERE o.id = $1
         AND om.user_id = $2
         AND om.status = 'active'
       LIMIT 1`,
      [organization_id, userId],
    );
    const row = orgRes.rows[0];
    if (!row) {
      return jsonNoStore(
        {
          error:
            "Active organization membership is required for organization templates.",
        },
        403,
      );
    }
    orgName = row.name;
  }

  const intakeJson =
    intake_schema && intake_schema.length > 0
      ? JSON.stringify(intake_schema)
      : null;
  const checklistJson =
    checklist_slots && checklist_slots.length > 0 && target_kind === "dropbox"
      ? JSON.stringify(checklist_slots)
      : null;
  const ipHash = hashClientIp(request);

  const created = await withTransaction(async (client) => {
    const res = await client.query<Omit<TemplateRow, "organization_name">>(
      `INSERT INTO request_templates (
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
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb)
       RETURNING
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
         checklist_slots_json,
         created_at,
         updated_at`,
      [
        userId,
        organization_id,
        name,
        category,
        target_kind,
        default_ttl_seconds,
        require_pin,
        burn_after_view,
        target_kind === "transfer" ? require_attestation : false,
        target_kind === "transfer" && require_attestation
          ? required_attestation_count
          : 1,
        target_kind === "transfer" ? watermark_preview : false,
        max_downloads,
        max_submissions,
        quorum_threshold,
        intakeJson,
        checklistJson,
      ],
    );
    const inserted = res.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: organization_id ? "org" : "user",
      scopeId: organization_id ?? userId,
      actorUserId: userId,
      eventType: "template.created",
      targetId: inserted.id,
      metadata: {
        target_kind,
        category,
      },
      ipHash,
    });

    return serializeTemplate({ ...inserted, organization_name: orgName });
  });

  return jsonNoStore({ template: created }, 201);
}
