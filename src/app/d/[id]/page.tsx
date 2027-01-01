import type { Metadata } from "next";
import { headers } from "next/headers";
import { PortalShell } from "@/components/branding/PortalShell";
import { RevealTransferClient } from "@/components/reveal/RevealTransferClient";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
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
  title: "Private Delivery | Gateward",
  robots: { index: false, follow: false },
};

interface AvailabilityRow {
  organization_id: string | null;
  burn_after_view: boolean;
  max_downloads: number | null;
  download_count: number;
  available_at: Date | null;
  watermark_preview: boolean;
  require_fence_view: boolean;
  delivery_mode: "magic_link" | "split_key_email";
  pin_salt: Buffer | null;
  pin_required: boolean;
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
}

export default async function RevealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const hdrs = await headers();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const customHostname = hdrs.get(CUSTOM_HOSTNAME_HEADER);
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);
  const session = await getCurrentSession();

  let initialAvailable = false;
  let initialBurnAfterView = false;
  let initialMaxDownloads: number | null = null;
  let initialDownloadsRemaining: number | null = null;
  let initialAvailableAt: string | null = null;
  let initialWatermarkPreview = false;
  let initialRequireFenceView = false;
  let initialDeliveryMode: "magic_link" | "split_key_email" = "magic_link";
  let initialPinRequired = false;
  let initialPinSalt: string | null = null;
  let branding: BrandingConfig | null = null;

  const isValidTransferUuid = transferIdSchema.safeParse(id).success;

  if (isValidTransferUuid) {
    // Bot-proof read-only availability check: never fetches ciphertext or alters counters.
    // Branding is loaded only when the transfer is active and unexpired (never leaked on 410).
    const result = await query<AvailabilityRow>(
      `SELECT
         COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id) AS organization_id,
         t.burn_after_view,
         t.max_downloads,
         t.download_count,
         t.available_at,
         t.watermark_preview,
         t.require_fence_view,
         t.delivery_mode,
         t.pin_salt,
         (t.pin_verifier_hash IS NOT NULL AND t.pin_salt IS NOT NULL) AS pin_required,
         COALESCE(o.name, u.org_name) AS org_name,
         COALESCE(o.brand_logo_url, u.brand_logo_url) AS brand_logo_url,
         COALESCE(o.brand_accent_hex, u.brand_accent_hex) AS brand_accent_hex
       FROM transfers t
       LEFT JOIN users u ON u.id = t.sender_id
       LEFT JOIN dropboxes d ON d.id = t.dropbox_id
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN dispatch_batches b ON b.id = t.batch_id
       LEFT JOIN organizations o
         ON o.id = COALESCE(t.organization_id, d.organization_id, m.organization_id, b.organization_id)
       WHERE t.id = $1
         AND t.direction = 'outbound_link'
         AND t.status = 'active'
         AND t.expires_at > NOW()
         AND (t.max_downloads IS NULL OR t.download_count < t.max_downloads)
       LIMIT 1`,
      [id],
    );
    const row = result.rows[0];
    if (row && (!customOrgId || row.organization_id === customOrgId)) {
      initialAvailable = true;
      initialBurnAfterView = row.burn_after_view;
      initialMaxDownloads = row.max_downloads;
      initialDownloadsRemaining =
        row.max_downloads !== null
          ? Math.max(0, row.max_downloads - row.download_count)
          : null;
      initialAvailableAt = row.available_at
        ? row.available_at.toISOString()
        : null;
      initialWatermarkPreview = row.watermark_preview;
      initialRequireFenceView = row.require_fence_view;
      initialDeliveryMode = row.delivery_mode;
      initialPinRequired = row.pin_required;
      initialPinSalt = row.pin_salt
        ? encodeBase64Url(new Uint8Array(row.pin_salt))
        : null;
      branding = sanitizeStoredBranding(row);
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
      badgeLabel="Private delivery"
      badgeKey="delivery"
      customHostname={customHostname}
      reportTarget={isValidTransferUuid ? { kind: "transfer", id } : null}
    >
      <RevealTransferClient
        transferId={id}
        initialAvailable={initialAvailable}
        initialBurnAfterView={initialBurnAfterView}
        initialMaxDownloads={initialMaxDownloads}
        initialDownloadsRemaining={initialDownloadsRemaining}
        initialAvailableAt={initialAvailableAt}
        initialWatermarkPreview={initialWatermarkPreview}
        initialRequireFenceView={initialRequireFenceView}
        initialDeliveryMode={initialDeliveryMode}
        initialPinRequired={initialPinRequired}
        initialPinSalt={initialPinSalt}
        isAuthenticated={Boolean(session)}
      />
    </PortalShell>
  );
}
