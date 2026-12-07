import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import {
  roomIdSchema,
  UNIFORM_ROOM_UNAVAILABLE_BODY,
} from "@/lib/rooms/validation";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { sanitizeStoredBranding } from "@/lib/settings/branding";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface RoomInfoRow {
  id: string;
  organization_id: string | null;
  status: string;
  pin_required: boolean;
  pin_salt: Buffer | null;
  max_items: number;
  max_total_bytes: string;
  used_bytes: string;
  expires_at: Date;
  user_org_name: string | null;
  user_brand_logo_url: string | null;
  user_brand_accent_hex: string | null;
  team_org_name: string | null;
  team_brand_logo_url: string | null;
  team_brand_accent_hex: string | null;
}

interface RoomInfoRow {
  id: string;
  organization_id: string | null;
  status: string;
  guest_uploads_paused: boolean;
  pin_required: boolean;
  pin_salt: Buffer | null;
  max_items: number;
  max_total_bytes: string;
  used_bytes: string;
  expires_at: Date;
  user_org_name: string | null;
  user_brand_logo_url: string | null;
  user_brand_accent_hex: string | null;
  team_org_name: string | null;
  team_brand_logo_url: string | null;
  team_brand_accent_hex: string | null;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const limited = await enforceIpRateLimit(request, RATE_LIMITS.roomInfo);
  if (limited) return limited;

  const { id } = await context.params;
  if (!roomIdSchema.safeParse(id).success) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const customOrgId = request.headers.get(CUSTOM_ORG_ID_HEADER);
  const res = await query<RoomInfoRow>(
    `SELECT
       er.id,
       er.organization_id,
       er.status,
       er.guest_uploads_paused,
       er.pin_required,
       er.pin_salt,
       er.max_items,
       er.max_total_bytes,
       er.used_bytes,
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
    !row ||
    row.status !== "active" ||
    row.expires_at.getTime() <= Date.now() ||
    (customOrgId && row.organization_id !== customOrgId)
  ) {
    return jsonNoStore(UNIFORM_ROOM_UNAVAILABLE_BODY, 410);
  }

  const branding = row.organization_id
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

  return jsonNoStore({
    id: row.id,
    is_team: Boolean(row.organization_id),
    guest_uploads_paused: row.guest_uploads_paused,
    pin_required: row.pin_required,
    pin_salt: row.pin_salt ? encodeBase64Url(new Uint8Array(row.pin_salt)) : null,
    max_items: row.max_items,
    max_total_bytes: Number(row.max_total_bytes),
    used_bytes: Number(row.used_bytes),
    expires_at: row.expires_at.toISOString(),
    branding: {
      org_name: branding.orgName,
      brand_logo_url: branding.brandLogoUrl,
      brand_accent_hex: branding.brandAccentHex,
    },
  });
}
