import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  normalizePlanTier,
  resolveEffectivePlanTier,
  type PlanTier,
} from "@/lib/entitlements/plans";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { hashClientIp } from "@/lib/security/ip-hash";

export const SESSION_COOKIE_NAME = "gw_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

/**
 * Extracts a coarse `"Browser / OS"` family label without persisting raw user-agent strings.
 */
export function parseUserAgentFamily(userAgentHeader: string | null): string {
  const ua = userAgentHeader?.trim() ?? "";
  if (!ua) {
    return "Unknown client";
  }

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";
  else if (/curl|node|undici|gateward/i.test(ua)) browser = "CLI / API";

  let os = "Unknown OS";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  return `${browser} / ${os}`;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  publicKeyBase64Url: string;
  planTier: PlanTier;
  emailVerifiedAt: string | null;
  createdAt: string;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: AuthenticatedUser;
  operatorStepUpUntil?: string | null;
  operatorUnlockedUntil?: string | null;
  sandboxPreviewPlanTier?: PlanTier | null;
}

interface SessionLookupRow {
  session_id: string;
  operator_step_up_until: Date | null;
  operator_unlocked_until: Date | null;
  sandbox_preview_plan_tier: string | null;
  user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  public_key: Buffer;
  plan_tier: string;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
  suspended_at: Date | null;
  email_verified_at: Date | null;
  user_created_at: Date;
}

/**
 * Computes the SHA-256 hex digest of an opaque session token for DB persistence.
 * Raw session tokens are never stored in Postgres.
 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Generates an opaque 256-bit session token and persists its SHA-256 hash in `sessions`
 * along with coarse browser/OS family and salted IP hash prefix.
 */
export async function createSession(
  userId: string,
  request?: Request,
): Promise<{ token: string; expiresAt: Date }> {
  const token = encodeBase64Url(randomBytes(32));
  const tokenHash = hashSessionToken(token);
  const userAgentFamily = parseUserAgentFamily(
    request?.headers.get("user-agent") ?? null,
  );
  const ipHashPrefix = request ? hashClientIp(request).slice(0, 12) : null;

  const result = await query<{ expires_at: Date }>(
    `INSERT INTO sessions (user_id, token_hash, user_agent_family, ip_hash_prefix, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(secs => $5))
     RETURNING expires_at`,
    [userId, tokenHash, userAgentFamily, ipHashPrefix, SESSION_TTL_SECONDS],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("Failed to create session record.");
  }

  return {
    token,
    expiresAt: row.expires_at,
  };
}

/**
 * Attaches the hardened `HttpOnly`, `SameSite=Lax` session cookie to a response.
 */
export function setSessionCookie(
  response: NextResponse,
  token: string,
  expiresAt: Date,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/**
 * Clears the session cookie from the client browser.
 */
export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

/**
 * Resolves the currently authenticated user session from the `gw_session` cookie.
 * Returns `null` when missing, expired, or invalid.
 */
export async function getCurrentSession(): Promise<AuthenticatedSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!token) {
    return null;
  }

  const tokenHash = hashSessionToken(token);
  const result = await query<SessionLookupRow>(
    `SELECT
       s.id AS session_id,
       s.operator_step_up_until,
       s.operator_unlocked_until,
       oss.preview_plan_tier AS sandbox_preview_plan_tier,
       u.id AS user_id,
       u.email,
       u.first_name,
       u.last_name,
       u.public_key,
       u.plan_tier,
       u.plan_override_tier,
       u.plan_override_expires_at,
       u.suspended_at,
       u.email_verified_at,
       u.created_at AS user_created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN operator_sandbox_sessions oss
       ON oss.session_id = s.id
      AND oss.expires_at > NOW()
     WHERE s.token_hash = $1
       AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash],
  );

  const row = result.rows[0];
  if (!row || Boolean(row.suspended_at)) {
    return null;
  }

  // Throttled fire-and-forget last_seen_at update so reads never block on writes.
  void query(
    `UPDATE sessions
     SET last_seen_at = NOW()
     WHERE id = $1
       AND last_seen_at < NOW() - INTERVAL '60 seconds'`,
    [row.session_id],
  ).catch(() => undefined);

  const isVerifiedOperator =
    Boolean(row.email_verified_at) && isOperatorEmail(row.email);
  const sandboxPreviewPlanTier =
    isVerifiedOperator && row.sandbox_preview_plan_tier
      ? normalizePlanTier(row.sandbox_preview_plan_tier)
      : null;

  return {
    sessionId: row.session_id,
    operatorStepUpUntil: row.operator_step_up_until
      ? row.operator_step_up_until.toISOString()
      : null,
    operatorUnlockedUntil: row.operator_unlocked_until
      ? row.operator_unlocked_until.toISOString()
      : null,
    sandboxPreviewPlanTier,
    user: {
      id: row.user_id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      publicKeyBase64Url: encodeBase64Url(new Uint8Array(row.public_key)),
      planTier:
        sandboxPreviewPlanTier ??
        resolveEffectivePlanTier(
          row.plan_tier,
          row.plan_override_tier,
          row.plan_override_expires_at,
        ),
      emailVerifiedAt: row.email_verified_at
        ? row.email_verified_at.toISOString()
        : null,
      createdAt: row.user_created_at.toISOString(),
    },
  };
}

/**
 * Revokes the caller's active session row in Postgres if present.
 */
export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!token) {
    return;
  }

  const tokenHash = hashSessionToken(token);
  await query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
}

/**
 * Revokes all active sessions for a user (used after account recovery).
 */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  await query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
}
