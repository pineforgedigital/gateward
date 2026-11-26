import { computePublicKeyFingerprint } from "@/lib/crypto";
import { query } from "@/lib/db";
import { parseStoredIntakeSchema } from "@/lib/dropboxes/validation";
import {
  formatShortFingerprint,
  type PortalListedDropbox,
  type PortalMemberFingerprint,
  portalSlugSchema,
  type PublicFirmPortalData,
} from "@/lib/orgs/portal-shared";
import type { OrgRole } from "@/lib/orgs/validation";
import { sanitizeStoredBranding } from "@/lib/settings/branding";

export * from "@/lib/orgs/portal-shared";

interface PortalOrgRow {
  id: string;
  name: string;
  portal_enabled: boolean;
  portal_slug: string | null;
  portal_headline: string | null;
  portal_description: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
  verified_hostname: string | null;
}

interface PortalDropboxRow {
  id: string;
  title: string;
  max_size_bytes: string;
  intake_schema_json: unknown;
  expires_at: Date;
}

interface PortalMemberKeyRow {
  role: OrgRole;
  public_key: Buffer;
  key_version: number;
}

async function hydratePortalRow(
  orgRow: PortalOrgRow,
): Promise<PublicFirmPortalData> {
  const branding = sanitizeStoredBranding({
    org_name: orgRow.name,
    brand_logo_url: orgRow.brand_logo_url,
    brand_accent_hex: orgRow.brand_accent_hex,
  });

  if (!orgRow.portal_enabled) {
    return {
      orgId: orgRow.id,
      orgName: branding.orgName ?? orgRow.name,
      portalEnabled: false,
      portalSlug: orgRow.portal_slug,
      headline: null,
      description: null,
      branding,
      verifiedHostname: orgRow.verified_hostname,
      listedDropboxes: [],
      memberFingerprints: [],
    };
  }

  const [dropboxesRes, membersRes] = await Promise.all([
    query<PortalDropboxRow>(
      `SELECT id, title, max_size_bytes, intake_schema_json, expires_at
       FROM dropboxes
       WHERE organization_id = $1
         AND listed_on_portal = TRUE
         AND status = 'active'
         AND expires_at > NOW()
         AND submission_count < max_submissions
       ORDER BY created_at DESC
       LIMIT 24`,
      [orgRow.id],
    ),
    query<PortalMemberKeyRow>(
      `SELECT
         om.role,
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
       ORDER BY
         CASE om.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
         om.created_at ASC
       LIMIT 20`,
      [orgRow.id],
    ),
  ]);

  const listedDropboxes: PortalListedDropbox[] = dropboxesRes.rows.map((row) => {
    const parsedIntake = parseStoredIntakeSchema(row.intake_schema_json);
    return {
      id: row.id,
      title: row.title,
      maxSizeBytes: Number(row.max_size_bytes),
      intakeCount: parsedIntake ? parsedIntake.length : 0,
      expiresAt: row.expires_at.toISOString(),
      intakeSchema: parsedIntake,
    };
  });

  const memberFingerprints: PortalMemberFingerprint[] = await Promise.all(
    membersRes.rows.map(async (row) => {
      const digest = await computePublicKeyFingerprint(
        new Uint8Array(row.public_key),
      );
      return {
        role: row.role,
        keyVersion: row.key_version,
        fingerprintShort: formatShortFingerprint(digest),
      };
    }),
  );

  return {
    orgId: orgRow.id,
    orgName: branding.orgName ?? orgRow.name,
    portalEnabled: true,
    portalSlug: orgRow.portal_slug,
    headline: orgRow.portal_headline,
    description: orgRow.portal_description,
    branding,
    verifiedHostname: orgRow.verified_hostname,
    listedDropboxes,
    memberFingerprints,
  };
}

export async function loadPublicFirmPortalBySlug(
  slug: string,
  customOrgId: string | null,
): Promise<PublicFirmPortalData | null> {
  const normalized = slug.trim().toLowerCase();
  if (!portalSlugSchema.safeParse(normalized).success) {
    return null;
  }

  const res = await query<PortalOrgRow>(
    `SELECT
       o.id,
       o.name,
       o.portal_enabled,
       o.portal_slug,
       o.portal_headline,
       o.portal_description,
       o.brand_logo_url,
       o.brand_accent_hex,
       (
         SELECT d.hostname
         FROM org_custom_domains d
         WHERE d.organization_id = o.id
           AND d.status = 'verified'
         ORDER BY d.verified_at DESC NULLS LAST
         LIMIT 1
       ) AS verified_hostname
     FROM organizations o
     WHERE o.portal_slug = $1
     LIMIT 1`,
    [normalized],
  );

  const orgRow = res.rows[0];
  if (!orgRow || !orgRow.portal_enabled) {
    return null;
  }
  if (customOrgId && orgRow.id !== customOrgId) {
    return null;
  }

  return hydratePortalRow(orgRow);
}

export async function loadPublicFirmPortalByOrgId(
  orgId: string,
): Promise<PublicFirmPortalData | null> {
  const res = await query<PortalOrgRow>(
    `SELECT
       o.id,
       o.name,
       o.portal_enabled,
       o.portal_slug,
       o.portal_headline,
       o.portal_description,
       o.brand_logo_url,
       o.brand_accent_hex,
       (
         SELECT d.hostname
         FROM org_custom_domains d
         WHERE d.organization_id = o.id
           AND d.status = 'verified'
         ORDER BY d.verified_at DESC NULLS LAST
         LIMIT 1
       ) AS verified_hostname
     FROM organizations o
     WHERE o.id = $1
     LIMIT 1`,
    [orgId],
  );

  const orgRow = res.rows[0];
  if (!orgRow) {
    return null;
  }
  return hydratePortalRow(orgRow);
}
