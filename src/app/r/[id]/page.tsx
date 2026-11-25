import { headers } from "next/headers";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import { GuestRoomPortal } from "@/components/rooms/GuestRoomPortal";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { roomIdSchema } from "@/lib/rooms/validation";
import {
  buildBrandAccentCss,
  sanitizeStoredBranding,
  type BrandingConfig,
} from "@/lib/settings/branding";

export const dynamic = "force-dynamic";

export default async function PublicExchangeRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const hdrs = await headers();
  const nonce = hdrs.get("x-nonce") ?? undefined;
  const customOrgId = hdrs.get(CUSTOM_ORG_ID_HEADER);

  let available = false;
  let pinRequired = false;
  let pinSaltB64: string | null = null;
  let expiresAtIso = "";
  let branding: BrandingConfig | null = null;

  if (roomIdSchema.safeParse(id).success) {
    const res = await query<{
      id: string;
      organization_id: string | null;
      is_active: boolean;
      pin_required: boolean;
      pin_salt: Buffer | null;
      expires_at: Date;
      user_org_name: string | null;
      user_brand_logo_url: string | null;
      user_brand_accent_hex: string | null;
      team_org_name: string | null;
      team_brand_logo_url: string | null;
      team_brand_accent_hex: string | null;
    }>(
      `SELECT
         er.id,
         er.organization_id,
         (er.status = 'active' AND er.expires_at > NOW()) AS is_active,
         er.pin_required,
         er.pin_salt,
         er.expires_at,
         u.org_name AS user_org_name,
         u.brand_logo_url AS user_brand_logo_url,
         u.brand_accent_hex AS user_brand_accent_hex,
         o.name AS team_org_name,
         o.brand_logo_url AS team_brand_logo_url,
         o.brand_accent_hex AS team_brand_accent_hex
       FROM exchange_rooms er
       JOIN users u ON u.id = er.creator_user_id
       LEFT JOIN organizations o ON o.id = er.organization_id
       WHERE er.id = $1
       LIMIT 1`,
      [id],
    );
    const row = res.rows[0];
    if (
      row &&
      row.is_active &&
      (!customOrgId || row.organization_id === customOrgId)
    ) {
      available = true;
      pinRequired = row.pin_required;
      pinSaltB64 = row.pin_salt
        ? encodeBase64Url(new Uint8Array(row.pin_salt))
        : null;
      expiresAtIso = row.expires_at.toISOString();
      branding = row.organization_id
        ? sanitizeStoredBranding({
            org_name: row.team_org_name,
            brand_logo_url: row.team_brand_logo_url,
            brand_accent_hex: row.team_brand_accent_hex,
          })
        : sanitizeStoredBranding({
            org_name: row.user_org_name,
            brand_logo_url: row.user_brand_logo_url,
            brand_accent_hex: row.user_brand_accent_hex,
          });
    }
  }

  const brandAccentCss = branding
    ? buildBrandAccentCss(branding.brandAccentHex, ":root")
    : null;

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      {brandAccentCss && <style nonce={nonce}>{brandAccentCss}</style>}

      <BrandedPortalHeader branding={branding} badgeLabel="EXCHANGE ROOM" />

      <main className="mx-auto my-12 w-full max-w-3xl">
        <GuestRoomPortal
          roomId={id}
          available={available}
          pinRequired={pinRequired}
          pinSaltB64={pinSaltB64}
          expiresAtIso={expiresAtIso}
        />
      </main>

      <footer className="mx-auto w-full max-w-3xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
