import { headers } from "next/headers";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import {
  PublicDropboxUploader,
  type PublicDropboxInfo,
} from "@/components/dropbox/PublicDropboxUploader";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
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
  max_size_bytes: string;
  expires_at: Date;
  owner_public_key: Buffer;
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
}

export default async function PublicDropboxPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  let dropbox: PublicDropboxInfo | null = null;
  let branding: BrandingConfig | null = null;

  if (transferIdSchema.safeParse(id).success) {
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
    if (row) {
      dropbox = {
        id: row.id,
        title: row.title,
        maxSizeBytes: Number(row.max_size_bytes),
        expiresAt: row.expires_at.toISOString(),
        ownerPublicKey: encodeBase64Url(new Uint8Array(row.owner_public_key)),
      };
      branding = sanitizeStoredBranding(row);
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
