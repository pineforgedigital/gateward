import { notFound, redirect } from "next/navigation";
import {
  getCurrentSession,
  hashSessionToken,
  SESSION_COOKIE_NAME,
  type AuthenticatedSession,
} from "@/lib/auth/session";
import { query } from "@/lib/db";
import { normalizePlanTier, type PlanTier } from "@/lib/entitlements/plans";
import {
  isOperatorEmail,
  parseOperatorEmailAllowlist,
} from "@/lib/operator/allowlist";
import {
  getSystemSettings,
  hasConfiguredDatabase,
  mergeSettingsWithSandbox,
  type SandboxDraftSettings,
  type SystemSettings,
} from "@/lib/operator/settings";
import { jsonNoStore } from "@/lib/transfers/responses";

export { isOperatorEmail, parseOperatorEmailAllowlist };

export const OPERATOR_UNLOCK_TTL_MINUTES = 30;
export const OPERATOR_UNLOCK_SLIDING_REFRESH_MINUTES = 25;

/**
 * Requires an active interactive session whose email is both verified (`emailVerifiedAt !== null`)
 * and explicitly listed in `OPERATOR_EMAILS`.
 */
export function isVerifiedOperatorSession(
  session: AuthenticatedSession | null,
  env: Record<string, string | undefined> = process.env,
): session is AuthenticatedSession {
  if (!session) {
    return false;
  }
  if (!session.user.emailVerifiedAt) {
    return false;
  }
  return isOperatorEmail(session.user.email, env);
}

/**
 * Checks whether the current operator session has an active entry unlock window (`operator_unlocked_until > NOW()`).
 */
export function isOperatorConsoleUnlocked(
  session: AuthenticatedSession | null,
  nowMs: number = Date.now(),
): boolean {
  if (!session?.operatorUnlockedUntil) {
    return false;
  }
  const expiresMs = Date.parse(session.operatorUnlockedUntil);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

/**
 * Strictly sanitizes post-unlock redirect targets to prevent open redirects or loops.
 */
export function sanitizeOperatorNextPath(raw?: string | null): string {
  if (!raw) {
    return "/operator";
  }
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/operator") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return "/operator";
  }
  const pathOnly = trimmed.split("?")[0] ?? "";
  if (
    pathOnly !== "/operator" &&
    !pathOnly.startsWith("/operator/")
  ) {
    return "/operator";
  }
  const normalizedPath = pathOnly.replace(/\/+$/, "") || "/operator";
  if (
    normalizedPath === "/operator/unlock" ||
    normalizedPath.startsWith("/operator/unlock/")
  ) {
    return "/operator";
  }
  return trimmed;
}

export type OperatorApiAuthResult =
  | { readonly ok: true; readonly session: AuthenticatedSession }
  | { readonly ok: false; readonly response: Response };

export function operatorNotFoundResponse(): Response {
  return jsonNoStore({ error: "Not found." }, 404);
}

export function operatorUnlockRequiredResponse(): Response {
  return jsonNoStore(
    {
      error: "Admin console unlock required.",
      code: "OPERATOR_UNLOCK_REQUIRED",
    },
    403,
  );
}

/**
 * Enforces strict interactive operator auth for `/api/operator/*`:
 * - Explicitly rejects any `Authorization` header (including `gw_live_*` Bearer API keys) with 404
 * - Requires an active `gw_session` cookie, `email_verified_at IS NOT NULL`, and match against `OPERATOR_EMAILS` (404 otherwise)
 * - When `requireUnlock !== false` (default), requires active `operator_unlocked_until > NOW()` (else 403 `OPERATOR_UNLOCK_REQUIRED`)
 * - Performs throttled sliding-window extension of `operator_unlocked_until` on active API calls.
 */
export async function requireOperatorApiSession(
  request: Request,
  env: Record<string, string | undefined> = process.env,
  getSessionFn: () => Promise<AuthenticatedSession | null> = getCurrentSession,
  options?: { requireUnlock?: boolean },
): Promise<OperatorApiAuthResult> {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.trim().length > 0) {
    return { ok: false, response: operatorNotFoundResponse() };
  }

  const session = await getSessionFn();
  if (!isVerifiedOperatorSession(session, env)) {
    return { ok: false, response: operatorNotFoundResponse() };
  }

  if (options?.requireUnlock !== false) {
    if (!isOperatorConsoleUnlocked(session)) {
      return { ok: false, response: operatorUnlockRequiredResponse() };
    }

    if (hasConfiguredDatabase()) {
      void query(
        `UPDATE sessions
         SET operator_unlocked_until = NOW() + make_interval(mins => $2)
         WHERE id = $1
           AND operator_unlocked_until IS NOT NULL
           AND operator_unlocked_until > NOW()
           AND operator_unlocked_until < NOW() + make_interval(mins => $3)`,
        [
          session.sessionId,
          OPERATOR_UNLOCK_TTL_MINUTES,
          OPERATOR_UNLOCK_SLIDING_REFRESH_MINUTES,
        ],
      ).catch(() => undefined);
    }
  }

  return { ok: true, session };
}

/**
 * Server Component page guard for locked `/operator/*` pages:
 * - Non-operators / unverified -> 404 (`notFound()`)
 * - Verified operators with expired/absent unlock -> redirect to `/operator/unlock?next=...`
 */
export async function requireUnlockedOperatorPage(
  currentPath: string = "/operator",
): Promise<AuthenticatedSession> {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }
  if (!isOperatorConsoleUnlocked(session)) {
    const safeNext = sanitizeOperatorNextPath(currentPath);
    const suffix =
      safeNext === "/operator" ? "" : `?next=${encodeURIComponent(safeNext)}`;
    redirect(`/operator/unlock${suffix}`);
  }
  return session;
}

function extractSessionTokenFromRequest(request: {
  cookies?: { get(name: string): { value: string } | undefined };
  headers?: { get(name: string): string | null };
}): string | undefined {
  const fromStore = request.cookies?.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (fromStore) {
    return fromStore;
  }
  const cookieHeader = request.headers?.get("cookie");
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      const val = part.slice(idx + 1).trim();
      if (val) {
        try {
          return decodeURIComponent(val);
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

export interface OperatorRequestSandboxContext {
  readonly draftSettings: SandboxDraftSettings;
  readonly previewPlanTier: PlanTier | null;
  readonly expiresAt: string;
}

export interface OperatorRequestContext {
  readonly isVerifiedOperator: boolean;
  readonly sessionId: string | null;
  readonly userId: string | null;
  readonly sandbox: OperatorRequestSandboxContext | null;
}

const ANONYMOUS_OPERATOR_CONTEXT: OperatorRequestContext = {
  isVerifiedOperator: false,
  sessionId: null,
  userId: null,
  sandbox: null,
};

/**
 * Single DB round-trip request-level check used by proxy, `/api/system/status`,
 * and public blocklist/pause routes to establish verified operator immunity and
 * any active private operator sandbox session without trusting client headers/cookies.
 */
export async function resolveOperatorRequestContext(
  request: {
    cookies?: { get(name: string): { value: string } | undefined };
    headers?: { get(name: string): string | null };
  },
  env: Record<string, string | undefined> = process.env,
): Promise<OperatorRequestContext> {
  if (parseOperatorEmailAllowlist(env.OPERATOR_EMAILS).size === 0) {
    return ANONYMOUS_OPERATOR_CONTEXT;
  }
  const token = extractSessionTokenFromRequest(request);
  if (
    !token ||
    token.length < 16 ||
    token.length > 256 ||
    !hasConfiguredDatabase()
  ) {
    return ANONYMOUS_OPERATOR_CONTEXT;
  }

  try {
    const tokenHash = hashSessionToken(token);
    const res = await query<{
      session_id: string;
      user_id: string;
      email: string;
      email_verified_at: Date | null;
      suspended_at: Date | null;
      draft_settings_json: SandboxDraftSettings | null;
      preview_plan_tier: string | null;
      sandbox_expires_at: Date | null;
    }>(
      `SELECT
         s.id AS session_id,
         u.id AS user_id,
         u.email,
         u.email_verified_at,
         u.suspended_at,
         oss.draft_settings_json,
         oss.preview_plan_tier,
         oss.expires_at AS sandbox_expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN operator_sandbox_sessions oss
         ON oss.session_id = s.id
        AND oss.operator_user_id = u.id
        AND oss.expires_at > NOW()
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash],
    );

    const row = res.rows[0];
    if (!row || !row.email_verified_at || Boolean(row.suspended_at)) {
      return ANONYMOUS_OPERATOR_CONTEXT;
    }
    if (!isOperatorEmail(row.email, env)) {
      return ANONYMOUS_OPERATOR_CONTEXT;
    }

    const sandbox: OperatorRequestSandboxContext | null = row.sandbox_expires_at
      ? {
          draftSettings: row.draft_settings_json ?? {},
          previewPlanTier: row.preview_plan_tier
            ? normalizePlanTier(row.preview_plan_tier)
            : null,
          expiresAt:
            row.sandbox_expires_at instanceof Date
              ? row.sandbox_expires_at.toISOString()
              : new Date(String(row.sandbox_expires_at)).toISOString(),
        }
      : null;

    return {
      isVerifiedOperator: true,
      sessionId: row.session_id,
      userId: row.user_id,
      sandbox,
    };
  } catch {
    return ANONYMOUS_OPERATOR_CONTEXT;
  }
}

export async function isRequestFromVerifiedOperator(
  request: {
    cookies?: { get(name: string): { value: string } | undefined };
    headers?: { get(name: string): string | null };
  },
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const ctx = await resolveOperatorRequestContext(request, env);
  return ctx.isVerifiedOperator;
}

/**
 * Resolves live `system_settings` merged with private sandbox draft overrides when
 * the request carries a verified operator session with an active sandbox row.
 */
export async function getEffectiveSystemSettingsForRequest(
  request: {
    cookies?: { get(name: string): { value: string } | undefined };
    headers?: { get(name: string): string | null };
  },
  env: Record<string, string | undefined> = process.env,
): Promise<{
  readonly live: SystemSettings;
  readonly effective: SystemSettings;
  readonly operator: OperatorRequestContext;
}> {
  const [live, operator] = await Promise.all([
    getSystemSettings(),
    resolveOperatorRequestContext(request, env),
  ]);
  const effective =
    operator.isVerifiedOperator && operator.sandbox
      ? mergeSettingsWithSandbox(live, operator.sandbox.draftSettings)
      : live;
  return { live, effective, operator };
}

/**
 * Enforces the `workspace_writes_paused` kill-switch on workspace resource creation endpoints.
 * Verified operators remain exempt unless previewing an active sandbox override.
 */
export async function enforceWorkspaceWritesOpen(request: {
  cookies?: { get(name: string): { value: string } | undefined };
  headers?: { get(name: string): string | null };
}): Promise<Response | null> {
  const { effective, operator } =
    await getEffectiveSystemSettingsForRequest(request);
  if (
    effective.workspaceWritesPaused &&
    (!operator.isVerifiedOperator || Boolean(operator.sandbox))
  ) {
    const res = jsonNoStore(
      {
        error:
          "New transfers, file requests, and rooms are temporarily paused by the site operator.",
        code: "WORKSPACE_WRITES_PAUSED",
      },
      503,
    );
    res.headers.set("Retry-After", "300");
    return res;
  }
  return null;
}
