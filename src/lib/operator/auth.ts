import { getCurrentSession, type AuthenticatedSession } from "@/lib/auth/session";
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
