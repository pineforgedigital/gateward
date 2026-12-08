import {
  type ApiKeyScope,
  hashApiKey,
  hasRequiredScope,
  isGatewardApiKeyFormat,
} from "@/lib/auth/api-keys";
import { type AuthenticatedUser, getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { resolveEffectivePlanTier } from "@/lib/entitlements/plans";
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { getSystemSettings } from "@/lib/operator/settings";
import {
  enforceApiKeyRateLimit,
  RATE_LIMITS,
} from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export interface AuthContext {
  readonly authType: "session" | "api_key";
  readonly user: AuthenticatedUser;
  readonly sessionId: string | null;
  readonly apiKeyId: string | null;
  readonly apiKeyScopes: readonly ApiKeyScope[] | null;
  readonly apiKeyOrganizationId: string | null;
}

export type AuthResolutionResult =
  | { readonly ok: true; readonly auth: AuthContext }
  | { readonly ok: false; readonly response: Response };

interface ApiKeyLookupRow {
  key_id: string;
  organization_id: string | null;
  scopes: string[];
  org_member_active: boolean;
  user_id: string;
  email: string;
  public_key: Buffer;
  plan_tier: string;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
  suspended_at: Date | null;
  email_verified_at: Date | null;
  user_created_at: Date;
}

/**
 * Resolves authentication from either `Authorization: Bearer gw_live_...` (with scope & rate-limit enforcement)
 * or the browser `gw_session` cookie. Never falls back to session if a malformed `Authorization: Bearer` header is sent.
 */
export async function resolveAuthContext(
  request: Request,
  requiredScope?: ApiKeyScope,
): Promise<AuthResolutionResult> {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.trim().length > 0) {
    const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
    const token = match?.[1]?.trim() ?? "";
    if (!token || !isGatewardApiKeyFormat(token)) {
      return {
        ok: false,
        response: jsonNoStore({ error: "Invalid API key." }, 401),
      };
    }

    const systemSettings = await getSystemSettings();
    if (systemSettings.apiKeysPaused) {
      const pausedRes = jsonNoStore(
        {
          error: "API key access is temporarily paused by the site operator.",
          code: "API_KEYS_PAUSED",
        },
        503,
      );
      pausedRes.headers.set("Retry-After", "300");
      return { ok: false, response: pausedRes };
    }

    const keyHash = hashApiKey(token);
    const result = await query<ApiKeyLookupRow>(
      `SELECT
         ak.id AS key_id,
         ak.organization_id,
         ak.scopes,
         CASE
           WHEN ak.organization_id IS NULL THEN TRUE
           ELSE EXISTS (
             SELECT 1
             FROM organization_members om
             WHERE om.organization_id = ak.organization_id
               AND om.user_id = ak.user_id
               AND om.status = 'active'
           )
         END AS org_member_active,
         u.id AS user_id,
         u.email,
         u.public_key,
         u.plan_tier,
         u.plan_override_tier,
         u.plan_override_expires_at,
         u.suspended_at,
         u.email_verified_at,
         u.created_at AS user_created_at
       FROM api_keys ak
       JOIN users u ON u.id = ak.user_id
       WHERE ak.key_hash = $1
         AND ak.revoked_at IS NULL
         AND (ak.expires_at IS NULL OR ak.expires_at > NOW())
       LIMIT 1`,
      [keyHash],
    );

    const row = result.rows[0];
    if (!row || Boolean(row.suspended_at)) {
      return {
        ok: false,
        response: jsonNoStore({ error: "Invalid or revoked API key." }, 401),
      };
    }

    if (!row.org_member_active) {
      return {
        ok: false,
        response: jsonNoStore(
          { error: "API key organization membership is no longer active." },
          403,
        ),
      };
    }

    if (row.organization_id) {
      const mfaDenied = await assertOrgMemberMfa(
        row.user_id,
        row.organization_id,
      );
      if (mfaDenied) {
        return { ok: false, response: mfaDenied };
      }
    }

    const rateLimited = await enforceApiKeyRateLimit(
      row.key_id,
      RATE_LIMITS.apiKeyRequest,
    );
    if (rateLimited) {
      return { ok: false, response: rateLimited };
    }

    if (requiredScope && !hasRequiredScope(row.scopes, requiredScope)) {
      return {
        ok: false,
        response: jsonNoStore(
          {
            error: `API key is missing required scope: ${requiredScope}.`,
            code: "INSUFFICIENT_SCOPE",
            required_scope: requiredScope,
          },
          403,
        ),
      };
    }

    // Throttled fire-and-forget usage update so hot transfer routes never stall.
    void query(
      `UPDATE api_keys
       SET last_used_at = NOW()
       WHERE id = $1
         AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '60 seconds')`,
      [row.key_id],
    ).catch(() => undefined);

    return {
      ok: true,
      auth: {
        authType: "api_key",
        sessionId: null,
        apiKeyId: row.key_id,
        apiKeyScopes: row.scopes as ApiKeyScope[],
        apiKeyOrganizationId: row.organization_id,
        user: {
          id: row.user_id,
          email: row.email,
          publicKeyBase64Url: encodeBase64Url(new Uint8Array(row.public_key)),
          planTier: resolveEffectivePlanTier(
            row.plan_tier,
            row.plan_override_tier,
            row.plan_override_expires_at,
          ),
          emailVerifiedAt: row.email_verified_at
            ? row.email_verified_at.toISOString()
            : null,
          createdAt: row.user_created_at.toISOString(),
        },
      },
    };
  }

  const session = await getCurrentSession();
  if (!session) {
    return {
      ok: false,
      response: jsonNoStore({ error: "Authentication required." }, 401),
    };
  }

  return {
    ok: true,
    auth: {
      authType: "session",
      sessionId: session.sessionId,
      apiKeyId: null,
      apiKeyScopes: null,
      apiKeyOrganizationId: null,
      user: session.user,
    },
  };
}

/**
 * Enforces organization isolation for org-bound API keys (`apiKeyOrganizationId !== null`).
 * Browser sessions and personal (unscoped) API keys pass through (`null`);
 * org-scoped API keys targeting a different organization or personal (`null`) scope get HTTP 403.
 */
export function assertApiKeyOrgAccess(
  auth: Pick<AuthContext, "authType" | "apiKeyOrganizationId">,
  targetOrgId: string | null,
): Response | null {
  if (auth.authType !== "api_key" || auth.apiKeyOrganizationId === null) {
    return null;
  }
  if (targetOrgId !== auth.apiKeyOrganizationId) {
    return jsonNoStore(
      {
        error: "API key is restricted to a different organization scope.",
        code: "API_KEY_ORG_SCOPE_MISMATCH",
      },
      403,
    );
  }
  return null;
}

/**
 * Resolves the target organization for resource creation: if the caller omitted
 * `organization_id` (`undefined`), defaults to an org-scoped API key's bound org.
 * Explicit `null` or another org UUID is preserved so `assertApiKeyOrgAccess` rejects it.
 */
export function resolveScopedTargetOrgId(
  auth: Pick<AuthContext, "apiKeyOrganizationId">,
  requestedOrgId: string | null | undefined,
): string | null {
  if (requestedOrgId !== undefined) {
    return requestedOrgId;
  }
  return auth.apiKeyOrganizationId ?? null;
}

/**
 * Enforces org-scoped API key boundaries on transfer records (`contact_drop` and
 * personal transfers are strictly personal; org-scoped API keys must match `resolvedOrgId`).
 */
export function assertTransferApiKeyOrgAccess(
  auth: Pick<AuthContext, "authType" | "apiKeyOrganizationId">,
  transfer: {
    direction: "outbound_link" | "inbound_dropbox" | "contact_drop";
    resolvedOrgId: string | null;
  },
): Response | null {
  return assertApiKeyOrgAccess(
    auth,
    transfer.direction === "contact_drop" ? null : transfer.resolvedOrgId,
  );
}
