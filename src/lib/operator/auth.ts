import {
  getCurrentSession,
  hashSessionToken,
  SESSION_COOKIE_NAME,
  type AuthenticatedSession,
} from "@/lib/auth/session";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

/**
 * Parses `OPERATOR_EMAILS` into a normalized lowercase Set.
 * Returns an empty Set when unset or blank so operator privileges are disabled by default.
 */
export function parseOperatorEmailAllowlist(rawValue?: string): Set<string> {
  if (!rawValue) {
    return new Set();
  }
  const emails = rawValue
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0 && entry.includes("@"));
  return new Set(emails);
}

export function isOperatorEmail(
  email: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const allowlist = parseOperatorEmailAllowlist(env.OPERATOR_EMAILS);
  if (allowlist.size === 0) {
    return false;
  }
  return allowlist.has(email.trim().toLowerCase());
}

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

export type OperatorApiAuthResult =
  | { readonly ok: true; readonly session: AuthenticatedSession }
  | { readonly ok: false; readonly response: Response };

export function operatorNotFoundResponse(): Response {
  return jsonNoStore({ error: "Not found." }, 404);
}

/**
 * Enforces strict interactive operator auth for `/api/operator/*`:
 * - Explicitly rejects any `Authorization` header (including `gw_live_*` Bearer API keys)
 * - Requires an active `gw_session` cookie
 * - Requires `email_verified_at IS NOT NULL`
 * - Requires match against `OPERATOR_EMAILS`
 * Always returns uniform `404` when unauthorized so the operator surface is non-discoverable.
 */
export async function requireOperatorApiSession(
  request: Request,
  env: Record<string, string | undefined> = process.env,
  getSessionFn: () => Promise<AuthenticatedSession | null> = getCurrentSession,
): Promise<OperatorApiAuthResult> {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.trim().length > 0) {
    return { ok: false, response: operatorNotFoundResponse() };
  }

  const session = await getSessionFn();
  if (!isVerifiedOperatorSession(session, env)) {
    return { ok: false, response: operatorNotFoundResponse() };
  }

  return { ok: true, session };
}

/**
 * Lightweight request-level check used by proxy/middleware to allow verified
 * operators through Maintenance Mode without trusting client headers.
 */
export async function isRequestFromVerifiedOperator(
  request: {
    cookies: { get(name: string): { value: string } | undefined };
  },
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!token || !process.env.DATABASE_URL?.trim()) {
    return false;
  }

  try {
    const tokenHash = hashSessionToken(token);
    const res = await query<{
      email: string;
      email_verified_at: Date | null;
      suspended_at: Date | null;
    }>(
      `SELECT u.email, u.email_verified_at, u.suspended_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row || !row.email_verified_at || Boolean(row.suspended_at)) {
      return false;
    }
    return isOperatorEmail(row.email, env);
  } catch {
    return false;
  }
}
