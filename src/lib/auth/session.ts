import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { normalizePlanTier, type PlanTier } from "@/lib/entitlements/plans";

export const SESSION_COOKIE_NAME = "gw_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export interface AuthenticatedUser {
  id: string;
  email: string;
  publicKeyBase64Url: string;
  planTier: PlanTier;
  createdAt: string;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: AuthenticatedUser;
}

interface SessionLookupRow {
  session_id: string;
  user_id: string;
  email: string;
  public_key: Buffer;
  plan_tier: string;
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
 * Generates an opaque 256-bit session token and persists its SHA-256 hash in `sessions`.
 */
export async function createSession(
  userId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = encodeBase64Url(randomBytes(32));
  const tokenHash = hashSessionToken(token);

  const result = await query<{ expires_at: Date }>(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + make_interval(secs => $3))
     RETURNING expires_at`,
    [userId, tokenHash, SESSION_TTL_SECONDS],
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
       u.id AS user_id,
       u.email,
       u.public_key,
       u.plan_tier,
       u.created_at AS user_created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    sessionId: row.session_id,
    user: {
      id: row.user_id,
      email: row.email,
      publicKeyBase64Url: encodeBase64Url(new Uint8Array(row.public_key)),
      planTier: normalizePlanTier(row.plan_tier),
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
