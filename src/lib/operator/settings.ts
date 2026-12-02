import { query } from "@/lib/db";

export const ANNOUNCEMENT_LEVELS = ["info", "warning", "critical"] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

export interface SystemSettings {
  readonly maintenanceMode: boolean;
  readonly maintenanceMessage: string | null;
  readonly signupsPaused: boolean;
  readonly guestUploadsPaused: boolean;
  readonly announcementBanner: string | null;
  readonly announcementLevel: AnnouncementLevel;
  readonly updatedByUserId: string | null;
  readonly updatedAt: string;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  maintenanceMode: false,
  maintenanceMessage: null,
  signupsPaused: false,
  guestUploadsPaused: false,
  announcementBanner: null,
  announcementLevel: "info",
  updatedByUserId: null,
  updatedAt: new Date(0).toISOString(),
};

export const SYSTEM_SETTINGS_CACHE_TTL_MS = 5_000;

interface SystemSettingsCacheEntry {
  readonly value: SystemSettings;
  readonly expiresAtMs: number;
}

interface SystemSettingsRow {
  maintenance_mode: boolean;
  maintenance_message: string | null;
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

function normalizeAnnouncementLevel(value: unknown): AnnouncementLevel {
  if (value === "warning" || value === "critical" || value === "info") {
    return value;
  }
  return "info";
}

export function mapSystemSettingsRow(row: SystemSettingsRow): SystemSettings {
  return {
    maintenanceMode: Boolean(row.maintenance_mode),
    maintenanceMessage: row.maintenance_message?.trim() || null,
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

export function invalidateSystemSettingsCache(): void {
  globalThis.__gatewardSystemSettingsCache = undefined;
}

/**
 * Loads singleton `system_settings` with a short 5s in-process TTL cache.
 * Fails open to `DEFAULT_SYSTEM_SETTINGS` if DB is unavailable (e.g. unit tests / build).
 */
export async function getSystemSettings(): Promise<SystemSettings> {
  const nowMs = Date.now();
  const cached = globalThis.__gatewardSystemSettingsCache;
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.value;
  }

  if (!process.env.DATABASE_URL?.trim()) {
    return DEFAULT_SYSTEM_SETTINGS;
  }

  try {
    const res = await query<SystemSettingsRow>(
      `SELECT
         maintenance_mode,
         maintenance_message,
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
 * Paths always exempted from Maintenance Mode blocking so healthchecks, billing webhooks,
 * operator sign-in/recovery, admin routes, and static assets remain reachable.
 */
export function isMaintenanceExemptPath(pathname: string): boolean {
  if (
    pathname === "/api/health" ||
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
 * (zero inline style attributes).
 */
export function renderMaintenanceHtml(
  message: string | null,
  nonce: string,
): string {
  const safeBody = escapeHtml(
    message?.trim() ||
      "Gateward is undergoing scheduled maintenance. Please check back shortly.",
  );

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
      align-items: center;
      justify-content: center;
      padding: 24px;
      background-color: #F7F9FC;
      color: #0A2540;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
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
