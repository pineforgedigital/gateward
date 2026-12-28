import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  type ChecklistSlotStatus,
  parseStoredIntakeSchema,
  UNIFORM_DROPBOX_UNAVAILABLE_BODY,
} from "@/lib/dropboxes/validation";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { sanitizeStoredBranding } from "@/lib/settings/branding";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface PublicDropboxRow {
  id: string;
  title: string;
  status: string;
  organization_id: string | null;
  quorum_threshold: number | null;
  max_size_bytes: string;
  max_submissions: number;
  submission_count: number;
  allow_partial_submission: boolean;
  intake_schema_json: unknown;
  expires_at: Date;
  owner_public_key: Buffer;
  owner_key_version: number;
  user_org_name: string | null;
  user_brand_logo_url: string | null;
  user_brand_accent_hex: string | null;
  team_org_name: string | null;
  team_brand_logo_url: string | null;
  team_brand_accent_hex: string | null;
}

interface PublicChecklistSlotRow {
  id: string;
  slot_key: string;
  label: string;
  description: string | null;
  instructions: string | null;
  accepted_extensions: string[] | null;
  strict_extensions: boolean;
  required: boolean;
  sort_order: number;
  status: ChecklistSlotStatus;
  review_note: string | null;
}

interface TeamRecipientKeyRow {
  user_id: string;
  public_key: Buffer;
  key_version: number;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(
    request,
    RATE_LIMITS.dropboxPublic,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }
  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);

  const result = await query<PublicDropboxRow>(
    `SELECT
       d.id,
       d.title,
       d.status,
       d.organization_id,
       d.quorum_threshold,
       d.max_size_bytes,
       d.max_submissions,
       d.submission_count,
       d.allow_partial_submission,
       d.intake_schema_json,
       d.expires_at,
       u.public_key AS owner_public_key,
       COALESCE(
         (
           SELECT uk.version
           FROM user_keys uk
           WHERE uk.user_id = u.id AND uk.status = 'active'
           LIMIT 1
         ),
         1
       )::int AS owner_key_version,
       u.org_name AS user_org_name,
       u.brand_logo_url AS user_brand_logo_url,
       u.brand_accent_hex AS user_brand_accent_hex,
       o.name AS team_org_name,
       o.brand_logo_url AS team_brand_logo_url,
       o.brand_accent_hex AS team_brand_accent_hex
     FROM dropboxes d
     JOIN users u ON u.id = d.owner_id
     LEFT JOIN organizations o ON o.id = d.organization_id
     WHERE d.id = $1
       AND d.status IN ('active', 'paused')
       AND d.expires_at > NOW()
       AND (
         d.submission_count < d.max_submissions
         OR EXISTS (
           SELECT 1
           FROM dropbox_checklist_slots s
           WHERE s.dropbox_id = d.id
             AND s.status = 'replacement_requested'
         )
       )
     LIMIT 1`,
    [id],
  );

  const row = result.rows[0];
  if (!row || (customOrgId && row.organization_id !== customOrgId)) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const slotsRes = await query<PublicChecklistSlotRow>(
    `SELECT
       id,
       slot_key,
       label,
       description,
       instructions,
       accepted_extensions,
       strict_extensions,
       required,
       sort_order,
       status,
       review_note
     FROM dropbox_checklist_slots
     WHERE dropbox_id = $1
     ORDER BY sort_order ASC, created_at ASC`,
    [row.id],
  );
  // Zero-knowledge guardrail: expose non-secret slot status & format hints only; never latest_transfer_id, filenames, or rename_pattern.
  const checklistSlots = slotsRes.rows.map((s) => ({
    id: s.id,
    slot_key: s.slot_key,
    label: s.label,
    description: s.description,
    instructions: s.instructions,
    accepted_extensions: s.accepted_extensions ?? [],
    strict_extensions: s.strict_extensions,
    required: s.required,
    sort_order: s.sort_order,
    status: s.status,
    review_note: s.status === "replacement_requested" ? s.review_note : null,
  }));
  const acceptsNewSubmissions = row.submission_count < row.max_submissions;

  if (row.organization_id) {
    const recipientsRes = await query<TeamRecipientKeyRow>(
      `SELECT
         om.user_id,
         u.public_key,
         COALESCE(
           (
             SELECT uk.version
             FROM user_keys uk
             WHERE uk.user_id = u.id AND uk.status = 'active'
             LIMIT 1
           ),
           1
         )::int AS key_version
       FROM organization_members om
       JOIN users u ON u.id = om.user_id
       WHERE om.organization_id = $1
         AND om.status = 'active'
       ORDER BY om.created_at ASC`,
      [row.organization_id],
    );

    if (
      recipientsRes.rows.length === 0 ||
      (row.quorum_threshold !== null &&
        recipientsRes.rows.length < row.quorum_threshold)
    ) {
      return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
    }

    const branding = sanitizeStoredBranding({
      org_name: row.team_org_name,
      brand_logo_url: row.team_brand_logo_url,
      brand_accent_hex: row.team_brand_accent_hex,
    });

    return jsonNoStore({
      id: row.id,
      title: row.title,
      paused: row.status === "paused",
      is_team: true,
      organization_name: branding.orgName ?? row.team_org_name,
      quorum_threshold: row.quorum_threshold,
      max_size_bytes: Number(row.max_size_bytes),
      accepts_new_submissions: acceptsNewSubmissions,
      allow_partial_submission: row.allow_partial_submission,
      intake_schema: parseStoredIntakeSchema(row.intake_schema_json),
      checklist_slots: checklistSlots,
      expires_at: row.expires_at.toISOString(),
      owner_public_key: null,
      owner_key_version: null,
      recipients: recipientsRes.rows.map((r) => ({
        user_id: r.user_id,
        public_key: encodeBase64Url(new Uint8Array(r.public_key)),
        key_version: r.key_version,
      })),
      branding: {
        org_name: branding.orgName,
        brand_logo_url: branding.brandLogoUrl,
        brand_accent_hex: branding.brandAccentHex,
      },
    });
  }

  const branding = sanitizeStoredBranding({
    org_name: row.user_org_name,
    brand_logo_url: row.user_brand_logo_url,
    brand_accent_hex: row.user_brand_accent_hex,
  });

  return jsonNoStore({
    id: row.id,
    title: row.title,
    paused: row.status === "paused",
    is_team: false,
    organization_name: null,
    quorum_threshold: null,
    max_size_bytes: Number(row.max_size_bytes),
    accepts_new_submissions: acceptsNewSubmissions,
    allow_partial_submission: row.allow_partial_submission,
    intake_schema: parseStoredIntakeSchema(row.intake_schema_json),
    checklist_slots: checklistSlots,
    expires_at: row.expires_at.toISOString(),
    owner_public_key: encodeBase64Url(new Uint8Array(row.owner_public_key)),
    owner_key_version: row.owner_key_version,
    recipients: null,
    branding: {
      org_name: branding.orgName,
      brand_logo_url: branding.brandLogoUrl,
      brand_accent_hex: branding.brandAccentHex,
    },
  });
}
