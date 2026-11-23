import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { UNIFORM_DROPBOX_UNAVAILABLE_BODY } from "@/lib/dropboxes/validation";
import { sanitizeStoredBranding } from "@/lib/settings/branding";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface PublicDropboxRow {
  id: string;
  title: string;
  max_size_bytes: string;
  expires_at: Date;
  owner_public_key: Buffer;
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const result = await query<PublicDropboxRow>(
    `SELECT
       d.id,
       d.title,
       d.max_size_bytes,
       d.expires_at,
       u.public_key AS owner_public_key,
       u.org_name,
       u.brand_logo_url,
       u.brand_accent_hex
     FROM dropboxes d
     JOIN users u ON u.id = d.owner_id
     WHERE d.id = $1
       AND d.status = 'active'
       AND d.expires_at > NOW()
       AND d.submission_count < d.max_submissions
     LIMIT 1`,
    [id],
  );

  const row = result.rows[0];
  if (!row) {
    return jsonNoStore(UNIFORM_DROPBOX_UNAVAILABLE_BODY, 410);
  }

  const branding = sanitizeStoredBranding(row);

  return jsonNoStore({
    id: row.id,
    title: row.title,
    max_size_bytes: Number(row.max_size_bytes),
    expires_at: row.expires_at.toISOString(),
    owner_public_key: encodeBase64Url(new Uint8Array(row.owner_public_key)),
    branding: {
      org_name: branding.orgName,
      brand_logo_url: branding.brandLogoUrl,
      brand_accent_hex: branding.brandAccentHex,
    },
  });
}
