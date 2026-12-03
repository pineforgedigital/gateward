import { query, withTransaction } from "@/lib/db";
import { parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import {
  getMaintenanceState,
  type MaintenanceState,
} from "@/lib/operator/maintenance";

export { getMaintenanceState, type MaintenanceState };

export const ANNOUNCEMENT_LEVELS = ["info", "warning", "critical"] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

export interface SystemSettings {
  readonly maintenanceMode: boolean;
  readonly maintenanceMessage: string | null;
  readonly maintenanceStartsAt: string | null;
  readonly maintenanceRevokeSessions: boolean;
  readonly maintenanceSessionsRevokedAt: string | null;
  readonly signupsPaused: boolean;
  readonly guestUploadsPaused: boolean;
  readonly announcementBanner: string | null;
  readonly announcementLevel: AnnouncementLevel;
  readonly updatedByUserId: string | null;
  readonly updatedAt: string;
}

export interface SandboxDraftSettings {
  readonly maintenance_mode?: boolean;
  readonly maintenance_message?: string | null;
  readonly maintenance_countdown_seconds?: number;
  readonly maintenance_starts_at?: string | null;
  readonly signups_paused?: boolean;
  readonly guest_uploads_paused?: boolean;
  readonly announcement_banner?: string | null;
  readonly announcement_level?: AnnouncementLevel;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  maintenanceMode: false,
  maintenanceMessage: null,
  maintenanceStartsAt: null,
  maintenanceRevokeSessions: false,
  maintenanceSessionsRevokedAt: null,
  signupsPaused: false,
  guestUploadsPaused: false,
  announcementBanner: null,
  announcementLevel: "info",
  updatedByUserId: null,
  updatedAt: new Date(0).toISOString(),
};

export const SYSTEM_SETTINGS_CACHE_TTL_MS = 3_000;

interface SystemSettingsCacheEntry {
  readonly value: SystemSettings;
  readonly expiresAtMs: number;
}

interface SystemSettingsRow {
  maintenance_mode: boolean;
  maintenance_message: string | null;
  maintenance_starts_at: Date | null;
  maintenance_revoke_sessions: boolean;
  maintenance_sessions_revoked_at: Date | null;
  signups_paused: boolean;
  guest_uploads_paused: boolean;
  announcement_banner: string | null;
  announcement_level: string;
  updated_by_user_id: string | null;
  updated_at: Date;
}

declare global {
  var __gatewardSystemSettingsCache: SystemSettingsCacheEntry | undefined;
}

export function hasConfiguredDatabase(): boolean {
  if (process.env.DATABASE_URL?.trim()) {
    return true;
  }
  return (
    process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test"
  );
}

function normalizeAnnouncementLevel(value: unknown): AnnouncementLevel {
  if (value === "warning" || value === "critical" || value === "info") {
    return value;
  }
  return "info";
}

function toIsoOrNull(val: Date | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : new Date(String(val)).toISOString();
}

export function mapSystemSettingsRow(row: SystemSettingsRow): SystemSettings {
  return {
    maintenanceMode: Boolean(row.maintenance_mode),
    maintenanceMessage: row.maintenance_message?.trim() || null,
    maintenanceStartsAt: toIsoOrNull(row.maintenance_starts_at),
    maintenanceRevokeSessions: Boolean(row.maintenance_revoke_sessions),
    maintenanceSessionsRevokedAt: toIsoOrNull(row.maintenance_sessions_revoked_at),
    signupsPaused: Boolean(row.signups_paused),
    guestUploadsPaused: Boolean(row.guest_uploads_paused),
    announcementBanner: row.announcement_banner?.trim() || null,
    announcementLevel: normalizeAnnouncementLevel(row.announcement_level),
    updatedByUserId: row.updated_by_user_id ?? null,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : new Date(String(row.updated_at)).toISOString(),
  };
}

export function mergeSettingsWithSandbox(
  live: SystemSettings,
  draft: SandboxDraftSettings | null | undefined,
): SystemSettings {
  if (!draft) {
    return live;
  }
  const maintenanceMode =
    draft.maintenance_mode !== undefined
      ? Boolean(draft.maintenance_mode)
      : live.maintenanceMode;
  const maintenanceStartsAt =
    draft.maintenance_mode === true
      ? (draft.maintenance_starts_at ?? null)
      : draft.maintenance_mode === false
        ? null
        : live.maintenanceStartsAt;

  return {
    ...live,
    maintenanceMode,
    maintenanceMessage:
      draft.maintenance_message !== undefined
        ? (draft.maintenance_message?.trim() || null)
        : live.maintenanceMessage,
    maintenanceStartsAt,
    signupsPaused:
      draft.signups_paused !== undefined
        ? Boolean(draft.signups_paused)
        : live.signupsPaused,
    guestUploadsPaused:
      draft.guest_uploads_paused !== undefined
        ? Boolean(draft.guest_uploads_paused)
        : live.guestUploadsPaused,
    announcementBanner:
      draft.announcement_banner !== undefined
        ? (draft.announcement_banner?.trim() || null)
        : live.announcementBanner,
    announcementLevel:
      draft.announcement_level !== undefined
        ? normalizeAnnouncementLevel(draft.announcement_level)
        : live.announcementLevel,
  };
}

export function invalidateSystemSettingsCache(): void {
  globalThis.__gatewardSystemSettingsCache = undefined;
}

/**
 * Loads singleton `system_settings` with a short 3s in-process TTL cache.
 * Fails open to `DEFAULT_SYSTEM_SETTINGS` if DB is unavailable (e.g. unit tests / build).
 */
export async function getSystemSettings(): Promise<SystemSettings> {
  const nowMs = Date.now();
  const cached = globalThis.__gatewardSystemSettingsCache;
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.value;
  }

  if (!hasConfiguredDatabase()) {
    return DEFAULT_SYSTEM_SETTINGS;
  }

  try {
    const res = await query<SystemSettingsRow>(
      `SELECT
         maintenance_mode,
         maintenance_message,
         maintenance_starts_at,
         maintenance_revoke_sessions,
         maintenance_sessions_revoked_at,
         signups_paused,
         guest_uploads_paused,
         announcement_banner,
         announcement_level,
         updated_by_user_id,
         updated_at
       FROM system_settings
       WHERE id = 1
       LIMIT 1`,
    );
    const row = res.rows[0];
    const mapped = row ? mapSystemSettingsRow(row) : DEFAULT_SYSTEM_SETTINGS;
    globalThis.__gatewardSystemSettingsCache = {
      value: mapped,
      expiresAtMs: nowMs + SYSTEM_SETTINGS_CACHE_TTL_MS,
    };
    return mapped;
  } catch {
    return DEFAULT_SYSTEM_SETTINGS;
  }
}

/**
 * Atomically revokes all non-operator sessions once when Maintenance Mode enters hard lockout
 * and `maintenance_revoke_sessions = TRUE`. Verified operator sessions are NEVER deleted.
 */
export async function revokeNonOperatorSessionsForMaintenance(): Promise<number> {
  if (!hasConfiguredDatabase()) {
    return 0;
  }

  const operatorEmails = Array.from(
    parseOperatorEmailAllowlist(process.env.OPERATOR_EMAILS),
  );

  const deletedCount = await withTransaction(async (client) => {
    const lockRes = await client.query<{
      maintenance_mode: boolean;
      maintenance_starts_at: Date | null;
      maintenance_revoke_sessions: boolean;
      maintenance_sessions_revoked_at: Date | null;
      updated_by_user_id: string | null;
    }>(
      `SELECT
         maintenance_mode,
         maintenance_starts_at,
         maintenance_revoke_sessions,
         maintenance_sessions_revoked_at,
         updated_by_user_id
       FROM system_settings
       WHERE id = 1
       FOR UPDATE`,
    );
    const row = lockRes.rows[0];
    if (
      !row ||
      !row.maintenance_mode ||
      !row.maintenance_revoke_sessions ||
      row.maintenance_sessions_revoked_at !== null
    ) {
      return 0;
    }
    if (
      row.maintenance_starts_at &&
      row.maintenance_starts_at.getTime() > Date.now()
    ) {
      return 0;
    }

    const delRes = await client.query(
      `DELETE FROM sessions s
       USING users u
       WHERE u.id = s.user_id
         AND ($2::uuid IS NULL OR s.user_id <> $2::uuid)
         AND NOT (
           u.email_verified_at IS NOT NULL
           AND LOWER(u.email) = ANY($1::text[])
         )`,
      [operatorEmails, row.updated_by_user_id],
    );

    await client.query(
      `UPDATE system_settings
       SET maintenance_sessions_revoked_at = NOW()
       WHERE id = 1`,
    );

    return delRes.rowCount ?? 0;
  });

  invalidateSystemSettingsCache();
  return deletedCount;
}

/**
 * Paths always exempted from Maintenance Mode blocking so healthchecks, status polling,
 * billing webhooks, operator sign-in/recovery, admin routes, and static assets remain reachable.
 */
export function isMaintenanceExemptPath(pathname: string): boolean {
  if (
    pathname === "/status" ||
    pathname === "/api/health" ||
    pathname === "/api/system/status" ||
    pathname.startsWith("/api/billing/webhook") ||
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/recovery" ||
    pathname.startsWith("/recovery/") ||
    pathname === "/reset-password" ||
    pathname.startsWith("/reset-password/") ||
    (pathname.startsWith("/api/auth/") && pathname !== "/api/auth/signup") ||
    pathname === "/operator" ||
    pathname.startsWith("/operator/") ||
    pathname.startsWith("/api/operator/") ||
    pathname.startsWith("/_next/") ||
    pathname === "/icon.svg" ||
    pathname === "/favicon.ico"
  ) {
    return true;
  }
  return false;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Renders a self-contained Crisp Light maintenance page honoring strict nonce CSP
 * (zero inline style attributes and zero inline scripts).
 */
export function renderMaintenanceHtml(
  message: string | null,
  nonce: string,
  options?: { isSandbox?: boolean },
): string {
  const isSandbox = Boolean(options?.isSandbox);
  const safeBody = escapeHtml(
    message?.trim() ||
      "Gateward is undergoing scheduled maintenance. Please check back shortly.",
  );

  const sandboxBannerHtml = isSandbox
    ? `<div class="sandbox-bar">
        <span class="sandbox-pill">SANDBOX PREVIEW — Only visible to you</span>
        <div class="sandbox-actions">
          <a href="/operator/sandbox">Edit Sandbox</a>
          <form method="POST" action="/api/operator/sandbox/exit">
            <button type="submit" class="exit-btn">Exit Sandbox</button>
          </form>
        </div>
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Gateward — Scheduled Maintenance</title>
  <style nonce="${escapeHtml(nonce)}">
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background-color: #F7F9FC;
      color: #0A2540;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .sandbox-bar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 60;
      background: #FEF3C7;
      border-bottom: 1px solid #F59E0B;
      color: #78350F;
      padding: 10px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12px;
      font-weight: 600;
    }
    .sandbox-pill {
      display: inline-block;
      background: #F59E0B;
      color: #FFFFFF;
      padding: 3px 10px;
      border-radius: 9999px;
    }
    .sandbox-actions {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .sandbox-actions form {
      margin: 0;
    }
    .exit-btn {
      cursor: pointer;
      border: 1px solid #B45309;
      background: #FFFFFF;
      color: #78350F;
      border-radius: 8px;
      padding: 5px 12px;
      font-size: 12px;
      font-weight: 600;
    }
    .exit-btn:hover {
      background: #FFFBEB;
    }
    .card {
      width: 100%;
      max-width: 480px;
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 16px;
      padding: 32px;
      box-shadow: 0 4px 16px rgba(10, 37, 64, 0.06);
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 9999px;
      background: #EEF2FF;
      color: #4338CA;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0 0 10px 0;
      font-size: 22px;
      line-height: 1.3;
    }
    p {
      margin: 0 0 20px 0;
      font-size: 14px;
      line-height: 1.6;
      color: #475569;
    }
    .footer {
      border-top: 1px solid #E2E8F0;
      padding-top: 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: #64748B;
    }
    a {
      color: #4F46E5;
      text-decoration: none;
      font-weight: 500;
    }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  ${sandboxBannerHtml}
  <main class="card">
    <span class="badge">Scheduled maintenance</span>
    <h1>Gateward is temporarily unavailable</h1>
    <p>${safeBody}</p>
    <div class="footer">
      <span>Existing links &amp; keys remain untouched.</span>
      <a href="/login">Operator sign in</a>
    </div>
  </main>
</body>
</html>`;
}
