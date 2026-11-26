import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  parseStoredChecklistSlots,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import type { MatterListItem } from "@/lib/matters/validation";
import {
  type EffectiveOrgPolicy,
  getOrgPolicy,
  loadEffectiveTransferPolicyForUser,
  mergeEffectiveOrgPolicies,
} from "@/lib/orgs/policies";
import type { OrgRole } from "@/lib/orgs/validation";
import type {
  RequestTemplateItem,
  TemplateCategory,
  TemplateTargetKind,
} from "@/lib/templates/validation";

export interface ValidatedMatterRow {
  readonly id: string;
  readonly creator_user_id: string;
  readonly organization_id: string | null;
  readonly status: "active" | "closed" | "burned";
}

export type MatterAttachmentResult =
  | { readonly ok: true; readonly matter: ValidatedMatterRow }
  | { readonly ok: false; readonly status: 400 | 403 | 404 | 409; readonly error: string };

/**
 * Verifies that an optional `matter_id` exists, is active, is accessible by `userId`,
 * and matches scope parity (`organization_id IS NULL` for personal items vs same `organization_id` for org items).
 */
export async function validateMatterAttachment(params: {
  matterId: string;
  userId: string;
  targetOrgId: string | null;
}): Promise<MatterAttachmentResult> {
  const res = await query<ValidatedMatterRow>(
    `SELECT id, creator_user_id, organization_id, status
     FROM matters
     WHERE id = $1
     LIMIT 1`,
    [params.matterId],
  );
  const matter = res.rows[0];
  if (!matter) {
    return {
      ok: false,
      status: 404,
      error: "Selected matter was not found.",
    };
  }

  if (matter.status !== "active") {
    return {
      ok: false,
      status: 409,
      error: `Cannot attach items to a ${matter.status} matter.`,
    };
  }

  if (matter.organization_id === null) {
    if (matter.creator_user_id !== params.userId) {
      return {
        ok: false,
        status: 403,
        error: "You do not have permission to attach items to this personal matter.",
      };
    }
    if (params.targetOrgId !== null) {
      return {
        ok: false,
        status: 400,
        error: "Organization-scoped items cannot attach to a personal matter.",
      };
    }
    return { ok: true, matter };
  }

  // Organization-scoped matter: enforce active membership & exact org scope parity.
  const memberRes = await query<{ id: string }>(
    `SELECT id
     FROM organization_members
     WHERE organization_id = $1
       AND user_id = $2
       AND status = 'active'
     LIMIT 1`,
    [matter.organization_id, params.userId],
  );
  if (memberRes.rowCount === 0) {
    return {
      ok: false,
      status: 403,
      error: "Active organization membership is required for this matter.",
    };
  }

  if (params.targetOrgId !== matter.organization_id) {
    return {
      ok: false,
      status: 400,
      error:
        "Items attached to an organization matter must belong to the same organization.",
    };
  }

  return { ok: true, matter };
}

export interface MatterOrgRecipientOption {
  readonly userId: string;
  readonly email: string;
  readonly publicKey: string;
  readonly keyVersion: number;
}

export interface MatterOrgOption {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: OrgRole;
  readonly recipients: readonly MatterOrgRecipientOption[];
}

export interface UserOrgPoliciesSummary {
  readonly personalPolicy: EffectiveOrgPolicy;
  readonly byOrgId: Record<string, EffectiveOrgPolicy>;
}

interface MatterWorkspaceRow {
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

interface TemplateWorkspaceRow {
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

interface MatterOrgMemberRow {
  org_id: string;
  org_name: string;
  org_slug: string;
  my_role: OrgRole;
  member_user_id: string;
  member_email: string;
  public_key: Buffer | null;
  key_version: number;
}

export async function listAccessibleMattersForUser(
  userId: string,
): Promise<MatterListItem[]> {
  const res = await query<MatterWorkspaceRow>(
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
     WHERE (m.creator_user_id = $1 AND m.organization_id IS NULL)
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
     ORDER BY m.created_at DESC
     LIMIT 100`,
    [userId],
  );

  return res.rows.map((row) => ({
    id: row.id,
    creator_user_id: row.creator_user_id,
    organization_id: row.organization_id,
    organization_name: row.organization_name,
    status: row.status,
    encrypted_matter_meta: encodeBase64Url(
      new Uint8Array(row.encrypted_matter_meta),
    ),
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
}

export async function listAccessibleTemplatesForUser(
  userId: string,
  targetKind?: TemplateTargetKind,
): Promise<RequestTemplateItem[]> {
  const res = await query<TemplateWorkspaceRow>(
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
     ORDER BY rt.created_at DESC
     LIMIT 100`,
    [userId, targetKind ?? null],
  );

  return res.rows.map((row) => ({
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
  }));
}

export async function loadActiveOrgOptionsWithRecipients(
  userId: string,
): Promise<MatterOrgOption[]> {
  const res = await query<MatterOrgMemberRow>(
    `SELECT
       o.id AS org_id,
       o.name AS org_name,
       o.slug AS org_slug,
       my_om.role AS my_role,
       mem.user_id AS member_user_id,
       u.email AS member_email,
       uk.public_key,
       COALESCE(uk.version, 1)::int AS key_version
     FROM organization_members my_om
     JOIN organizations o ON o.id = my_om.organization_id
     JOIN organization_members mem
       ON mem.organization_id = o.id
      AND mem.status = 'active'
     JOIN users u ON u.id = mem.user_id
     LEFT JOIN user_keys uk
       ON uk.user_id = mem.user_id
      AND uk.status = 'active'
     WHERE my_om.user_id = $1
       AND my_om.status = 'active'
     ORDER BY o.name ASC, mem.created_at ASC`,
    [userId],
  );

  const byOrg = new Map<
    string,
    {
      id: string;
      name: string;
      slug: string;
      role: OrgRole;
      recipients: MatterOrgRecipientOption[];
    }
  >();

  for (const row of res.rows) {
    let entry = byOrg.get(row.org_id);
    if (!entry) {
      entry = {
        id: row.org_id,
        name: row.org_name,
        slug: row.org_slug,
        role: row.my_role,
        recipients: [],
      };
      byOrg.set(row.org_id, entry);
    }
    if (
      row.public_key &&
      !entry.recipients.some((r) => r.userId === row.member_user_id)
    ) {
      entry.recipients.push({
        userId: row.member_user_id,
        email: row.member_email,
        publicKey: encodeBase64Url(new Uint8Array(row.public_key)),
        keyVersion: row.key_version,
      });
    }
  }

  return Array.from(byOrg.values());
}

export async function loadUserOrgPoliciesSummary(
  userId: string,
  orgIds: readonly string[],
): Promise<UserOrgPoliciesSummary> {
  const [personalPolicy, ...orgPolicies] = await Promise.all([
    loadEffectiveTransferPolicyForUser(userId, null),
    ...orgIds.map((id) => getOrgPolicy(id)),
  ]);

  const byOrgId: Record<string, EffectiveOrgPolicy> = {};
  for (let i = 0; i < orgIds.length; i++) {
    const id = orgIds[i]!;
    const policy = orgPolicies[i];
    if (policy) {
      byOrgId[id] = mergeEffectiveOrgPolicies([policy]);
    }
  }

  return { personalPolicy, byOrgId };
}
