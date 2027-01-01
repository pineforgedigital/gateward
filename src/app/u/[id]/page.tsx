import type { Metadata } from "next";
import { headers } from "next/headers";
import { PortalShell } from "@/components/branding/PortalShell";
import {
  PublicDropboxUploader,
  type PublicDropboxInfo,
} from "@/components/dropbox/PublicDropboxUploader";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  type ChecklistSlotStatus,
  parseStoredIntakeSchema,
} from "@/lib/dropboxes/validation";
import {
  CUSTOM_HOSTNAME_HEADER,
  CUSTOM_ORG_ID_HEADER,
} from "@/lib/orgs/domains";
import {
  buildBrandAccentCss,
  sanitizeStoredBranding,
  type BrandingConfig,
} from "@/lib/settings/branding";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "File Request | Gateward",
  robots: { index: false, follow: false },
};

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

interface TeamRecipientRow {
  user_id: string;
  public_key: Buffer;
  key_version: number;
}

export default async function PublicDropboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ slot?: string }>;
}) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  const hdrs = await headers();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);
  const customHostname = hdrs.get(CUSTOM_HOSTNAME_HEADER);

  let dropbox: PublicDropboxInfo | null = null;
  let branding: BrandingConfig | null = null;

  const isValidDropboxUuid = transferIdSchema.safeParse(id).success;

  if (isValidDropboxUuid) {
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
    if (row && (!customOrgId || row.organization_id === customOrgId)) {
      const intakeSchema = parseStoredIntakeSchema(row.intake_schema_json);
      const slotsRes = await query<{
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
      }>(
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
      const checklistSlots = slotsRes.rows.map((s) => ({
        id: s.id,
        slotKey: s.slot_key,
        label: s.label,
        description: s.description,
        instructions: s.instructions,
        acceptedExtensions: s.accepted_extensions ?? [],
        strictExtensions: s.strict_extensions,
        required: s.required,
        sortOrder: s.sort_order,
        status: s.status,
        reviewNote: s.status === "replacement_requested" ? s.review_note : null,
      }));
      const acceptsNewSubmissions = row.submission_count < row.max_submissions;
      if (row.organization_id) {
        const recipientsRes = await query<TeamRecipientRow>(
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

        const quorumSatisfied =
          row.quorum_threshold === null ||
          recipientsRes.rows.length >= row.quorum_threshold;

        if (recipientsRes.rows.length > 0 && quorumSatisfied) {
          branding = sanitizeStoredBranding({
            org_name: row.team_org_name,
            brand_logo_url: row.team_brand_logo_url,
            brand_accent_hex: row.team_brand_accent_hex,
          });
          dropbox = {
            id: row.id,
            title: row.title,
            paused: row.status === "paused",
            isTeam: true,
            organizationName: branding.orgName ?? row.team_org_name,
            quorumThreshold: row.quorum_threshold,
            maxSizeBytes: Number(row.max_size_bytes),
            acceptsNewSubmissions,
            allowPartialSubmission: row.allow_partial_submission,
            intakeSchema,
            checklistSlots,
            expiresAt: row.expires_at.toISOString(),
            ownerPublicKey: null,
            ownerKeyVersion: null,
            recipients: recipientsRes.rows.map((r) => ({
              userId: r.user_id,
              publicKey: encodeBase64Url(new Uint8Array(r.public_key)),
              keyVersion: r.key_version,
            })),
          };
        }
      } else {
        dropbox = {
          id: row.id,
          title: row.title,
          paused: row.status === "paused",
          isTeam: false,
          organizationName: null,
          quorumThreshold: null,
          maxSizeBytes: Number(row.max_size_bytes),
          acceptsNewSubmissions,
          allowPartialSubmission: row.allow_partial_submission,
          intakeSchema,
          checklistSlots,
          expiresAt: row.expires_at.toISOString(),
          ownerPublicKey: encodeBase64Url(
            new Uint8Array(row.owner_public_key),
          ),
          ownerKeyVersion: row.owner_key_version,
          recipients: null,
        };
        branding = sanitizeStoredBranding({
          org_name: row.user_org_name,
          brand_logo_url: row.user_brand_logo_url,
          brand_accent_hex: row.user_brand_accent_hex,
        });
      }
    }
  }

  const brandAccentCss = branding
    ? buildBrandAccentCss(branding.brandAccentHex, ":root")
    : null;

  return (
    <PortalShell
      branding={branding}
      brandAccentCss={brandAccentCss}
      nonce={nonce}
      badgeLabel="Private file upload"
      badgeKey="upload"
      customHostname={customHostname}
      reportTarget={isValidDropboxUuid ? { kind: "dropbox", id } : null}
    >
      <PublicDropboxUploader
        dropboxId={id}
        dropbox={dropbox}
        initialSlotKey={resolvedSearchParams.slot ?? null}
      />
    </PortalShell>
  );
}
