import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import {
  checkBrandingUpdateEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  sanitizeStoredBranding,
  updateBrandingSchema,
} from "@/lib/settings/branding";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface BrandingRow {
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const result = await query<BrandingRow>(
    `SELECT org_name, brand_logo_url, brand_accent_hex
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [session.user.id],
  );

  const row = result.rows[0];
  if (!row) {
    return jsonNoStore({ error: "User account not found." }, 404);
  }

  const sanitized = sanitizeStoredBranding(row);
  return jsonNoStore({
    org_name: sanitized.orgName,
    brand_logo_url: sanitized.brandLogoUrl,
    brand_accent_hex: sanitized.brandAccentHex,
  });
}

export async function PATCH(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.labelUpdate,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updateBrandingSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid branding parameters.",
      },
      400,
    );
  }

  const violation = checkBrandingUpdateEntitlement(
    session.user.planTier,
    parsed.data,
  );
  if (violation) {
    return planUpgradeRequiredResponse(violation);
  }

  const hasOrgName = parsed.data.org_name !== undefined;
  const hasLogoUrl = parsed.data.brand_logo_url !== undefined;
  const hasAccentHex = parsed.data.brand_accent_hex !== undefined;

  const updated = await query<BrandingRow>(
    `UPDATE users
     SET org_name = CASE WHEN $2 THEN $3 ELSE org_name END,
         brand_logo_url = CASE WHEN $4 THEN $5 ELSE brand_logo_url END,
         brand_accent_hex = CASE WHEN $6 THEN $7 ELSE brand_accent_hex END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING org_name, brand_logo_url, brand_accent_hex`,
    [
      session.user.id,
      hasOrgName,
      parsed.data.org_name ?? null,
      hasLogoUrl,
      parsed.data.brand_logo_url ?? null,
      hasAccentHex,
      parsed.data.brand_accent_hex ?? null,
    ],
  );

  const row = updated.rows[0];
  if (!row) {
    return jsonNoStore({ error: "User account not found." }, 404);
  }

  return jsonNoStore({
    org_name: row.org_name,
    brand_logo_url: row.brand_logo_url,
    brand_accent_hex: row.brand_accent_hex,
  });
}
