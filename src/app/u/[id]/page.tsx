import { headers } from "next/headers";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import {
  PublicDropboxUploader,
  type PublicDropboxInfo,
} from "@/components/dropbox/PublicDropboxUploader";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { parseStoredIntakeSchema } from "@/lib/dropboxes/validation";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import {
  buildBrandAccentCss,
  sanitizeStoredBranding,
  type BrandingConfig,
} from "@/lib/settings/branding";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface PublicDropboxRow {
  id: string;
  title: string;
  organization_id: string | null;
  quorum_threshold: number | null;
  max_size_bytes: string;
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
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const hdrs = await headers();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);

  let dropbox: PublicDropboxInfo | null = null;
  let branding: BrandingConfig | null = null;

  if (transferIdSchema.safeParse(id).success) {
    const result = await query<PublicDropboxRow>(
      `SELECT
         d.id,
         d.title,
         d.organization_id,
         d.quorum_threshold,
         d.max_size_bytes,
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
         AND d.status = 'active'
         AND d.expires_at > NOW()
         AND d.submission_count < d.max_submissions
       LIMIT 1`,
      [id],
    );

    const row = result.rows[0];
    if (row && (!customOrgId || row.organization_id === customOrgId)) {
      const intakeSchema = parseStoredIntakeSchema(row.intake_schema_json);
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
            isTeam: true,
            organizationName: branding.orgName ?? row.team_org_name,
            quorumThreshold: row.quorum_threshold,
            maxSizeBytes: Number(row.max_size_bytes),
            intakeSchema,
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
          isTeam: false,
          organizationName: null,
          quorumThreshold: null,
          maxSizeBytes: Number(row.max_size_bytes),
          intakeSchema,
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
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      {brandAccentCss && <style nonce={nonce}>{brandAccentCss}</style>}

      <BrandedPortalHeader branding={branding} badgeLabel="INBOUND DROPBOX" />

      <main className="mx-auto my-12 w-full max-w-3xl">
        <PublicDropboxUploader dropbox={dropbox} />
      </main>

      <footer className="mx-auto w-full max-w-3xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
