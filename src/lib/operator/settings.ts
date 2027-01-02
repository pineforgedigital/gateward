import { query, withTransaction } from "@/lib/db";
import { parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import {
  DEFAULT_MAINTENANCE_WARNING_SECONDS,
  getMaintenanceState,
  MAINTENANCE_SCOPES,
  type MaintenanceScope,
  type MaintenanceState,
} from "@/lib/operator/maintenance";

export {
  DEFAULT_MAINTENANCE_WARNING_SECONDS,
  getMaintenanceState,
  MAINTENANCE_SCOPES,
  type MaintenanceScope,
  type MaintenanceState,
};

export const ANNOUNCEMENT_LEVELS = ["info", "warning", "critical"] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

export const ANNOUNCEMENT_AUDIENCES = [
  "all",
  "public",
  "workspace",
  "status_only",
] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export const SIGNUP_AUTO_CODE_AUDIENCES = [
  "beta_only",
  "all_signups",
  "allowed_domains",
] as const;
export type SignupAutoCodeAudience =
  (typeof SIGNUP_AUTO_CODE_AUDIENCES)[number];

export type AnnouncementSurface = "public" | "workspace" | "status";

export interface SystemSettings {
  readonly maintenanceMode: boolean;
  readonly maintenanceScope: MaintenanceScope;
  readonly maintenanceMessage: string | null;
  readonly maintenanceStartsAt: string | null;
  readonly maintenanceEndsAt: string | null;
  readonly maintenanceAutoEnd: boolean;
  readonly maintenanceWarningSeconds: number;
  readonly maintenanceRevokeSessions: boolean;
  readonly maintenanceSessionsRevokedAt: string | null;
  readonly signupsPaused: boolean;
  readonly guestUploadsPaused: boolean;
  readonly workspaceWritesPaused: boolean;
  readonly apiKeysPaused: boolean;
  readonly nonCriticalEmailsPaused: boolean;
  readonly powStrictMode: boolean;
  readonly showPublicPricing: boolean;
  readonly showBillingIntervalToggle: boolean;
  readonly betaFeedbackEnabled: boolean;
  readonly accessCodesEnabled: boolean;
  readonly earlyAccessRequestsEnabled: boolean;
  readonly signupAutoCodeEnabled: boolean;
  readonly signupAutoCodeTier: "pro" | "team";
  readonly signupAutoCodeDurationDays: number;
  readonly signupAutoCodePrefix: string;
  readonly signupAutoCodeAudience: SignupAutoCodeAudience;
  readonly signupAutoCodeAllowedDomains: readonly string[];
  readonly signupAutoCodeClaimWindowDays: number | null;
  readonly signupAutoCodeMaxIssued: number | null;
  readonly signupAutoCodeSkipOrgInvites: boolean;
  readonly announcementBanner: string | null;
  readonly announcementLevel: AnnouncementLevel;
  readonly announcementAudience: AnnouncementAudience;
  readonly announcementCtaLabel: string | null;
  readonly announcementCtaHref: string | null;
  readonly announcementExpiresAt: string | null;
  readonly updatedByUserId: string | null;
  readonly updatedAt: string;
}

export interface SandboxDraftSettings {
  readonly maintenance_mode?: boolean;
  readonly maintenance_scope?: MaintenanceScope;
  readonly maintenance_message?: string | null;
  readonly maintenance_countdown_seconds?: number;
  readonly maintenance_starts_at?: string | null;
  readonly maintenance_ends_at?: string | null;
  readonly maintenance_auto_end?: boolean;
  readonly maintenance_warning_seconds?: number;
  readonly signups_paused?: boolean;
  readonly guest_uploads_paused?: boolean;
  readonly workspace_writes_paused?: boolean;
  readonly api_keys_paused?: boolean;
  readonly non_critical_emails_paused?: boolean;
  readonly pow_strict_mode?: boolean;
  readonly show_public_pricing?: boolean;
  readonly show_billing_interval_toggle?: boolean;
  readonly beta_feedback_enabled?: boolean;
  readonly access_codes_enabled?: boolean;
  readonly early_access_requests_enabled?: boolean;
  readonly announcement_banner?: string | null;
  readonly announcement_level?: AnnouncementLevel;
  readonly announcement_audience?: AnnouncementAudience;
  readonly announcement_cta_label?: string | null;
  readonly announcement_cta_href?: string | null;
  readonly announcement_expires_at?: string | null;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  maintenanceMode: false,
  maintenanceScope: "full",
  maintenanceMessage: null,
  maintenanceStartsAt: null,
  maintenanceEndsAt: null,
  maintenanceAutoEnd: false,
  maintenanceWarningSeconds: DEFAULT_MAINTENANCE_WARNING_SECONDS,
  maintenanceRevokeSessions: false,
  maintenanceSessionsRevokedAt: null,
  signupsPaused: false,
  guestUploadsPaused: false,
  workspaceWritesPaused: false,
  apiKeysPaused: false,
  nonCriticalEmailsPaused: false,
  powStrictMode: false,
  showPublicPricing: false,
  showBillingIntervalToggle: false,
  betaFeedbackEnabled: true,
  accessCodesEnabled: true,
  earlyAccessRequestsEnabled: true,
  signupAutoCodeEnabled: false,
  signupAutoCodeTier: "pro",
  signupAutoCodeDurationDays: 7,
  signupAutoCodePrefix: "BETA",
  signupAutoCodeAudience: "beta_only",
  signupAutoCodeAllowedDomains: [],
  signupAutoCodeClaimWindowDays: 14,
  signupAutoCodeMaxIssued: null,
  signupAutoCodeSkipOrgInvites: true,
  announcementBanner: null,
  announcementLevel: "info",
  announcementAudience: "all",
  announcementCtaLabel: null,
  announcementCtaHref: null,
  announcementExpiresAt: null,
  updatedByUserId: null,
  updatedAt: new Date(0).toISOString(),
};

export const SYSTEM_SETTINGS_CACHE_TTL_MS = 3_000;

interface SystemSettingsCacheEntry {
  readonly value: SystemSettings;
  readonly expiresAtMs: number;
}

export interface SystemSettingsRow {
  maintenance_mode: boolean;
  maintenance_scope?: string | null;
  maintenance_message: string | null;
  maintenance_starts_at: Date | null;
  maintenance_ends_at?: Date | null;
  maintenance_auto_end?: boolean | null;
  maintenance_warning_seconds?: number | null;
  maintenance_revoke_sessions: boolean;
  maintenance_sessions_revoked_at: Date | null;
  signups_paused: boolean;
  guest_uploads_paused: boolean;
  workspace_writes_paused?: boolean | null;
  api_keys_paused?: boolean | null;
  non_critical_emails_paused?: boolean | null;
  pow_strict_mode?: boolean | null;
  show_public_pricing?: boolean | null;
  show_billing_interval_toggle?: boolean | null;
  beta_feedback_enabled?: boolean | null;
  access_codes_enabled?: boolean | null;
  early_access_requests_enabled?: boolean | null;
  signup_auto_code_enabled?: boolean | null;
  signup_auto_code_tier?: string | null;
  signup_auto_code_duration_days?: number | null;
  signup_auto_code_prefix?: string | null;
  signup_auto_code_audience?: string | null;
  signup_auto_code_allowed_domains?: string[] | null;
  signup_auto_code_claim_window_days?: number | null;
  signup_auto_code_max_issued?: number | null;
  signup_auto_code_skip_org_invites?: boolean | null;
  announcement_banner: string | null;
  announcement_level: string;
  announcement_audience?: string | null;
  announcement_cta_label?: string | null;
  announcement_cta_href?: string | null;
  announcement_expires_at?: Date | null;
  updated_by_user_id: string | null;
  updated_at: Date;
}

export const SYSTEM_SETTINGS_COLUMNS_SQL = `
  maintenance_mode,
  maintenance_scope,
  maintenance_message,
  maintenance_starts_at,
  maintenance_ends_at,
  maintenance_auto_end,
  maintenance_warning_seconds,
  maintenance_revoke_sessions,
  maintenance_sessions_revoked_at,
  signups_paused,
  guest_uploads_paused,
  workspace_writes_paused,
  api_keys_paused,
  non_critical_emails_paused,
  pow_strict_mode,
  show_public_pricing,
  show_billing_interval_toggle,
  beta_feedback_enabled,
  access_codes_enabled,
  early_access_requests_enabled,
  signup_auto_code_enabled,
  signup_auto_code_tier,
  signup_auto_code_duration_days,
  signup_auto_code_prefix,
  signup_auto_code_audience,
  signup_auto_code_allowed_domains,
  signup_auto_code_claim_window_days,
  signup_auto_code_max_issued,
  signup_auto_code_skip_org_invites,
  announcement_banner,
  announcement_level,
  announcement_audience,
  announcement_cta_label,
  announcement_cta_href,
  announcement_expires_at,
  updated_by_user_id,
  updated_at
`;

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

function normalizeMaintenanceScope(value: unknown): MaintenanceScope {
  if (value === "read_only" || value === "workspace_only" || value === "full") {
    return value;
  }
  return "full";
}

function normalizeAnnouncementAudience(value: unknown): AnnouncementAudience {
  if (
    value === "public" ||
    value === "workspace" ||
    value === "status_only" ||
    value === "all"
  ) {
    return value;
  }
  return "all";
}

function clampWarningSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MAINTENANCE_WARNING_SECONDS;
  }
  return Math.max(0, Math.min(3600, Math.trunc(value)));
}

function toIsoOrNull(val: Date | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : new Date(String(val)).toISOString();
}

/**
 * Strictly validates announcement CTA hrefs: allows only root-relative paths (`/status`, `/security`)
 * or `https://` URLs with zero whitespace, control chars, or backslashes.
 */
export function sanitizeAnnouncementCtaHref(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) {
    return null;
  }
  if (/[\s\u0000-\u001f\u007f\\]/.test(trimmed)) {
    return null;
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) {
      return null;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Checks whether an active, unexpired announcement banner applies to a given UI surface.
 */
export function isAnnouncementActive(
  settings: {
    readonly announcementBanner: string | null;
    readonly announcementAudience?: AnnouncementAudience;
    readonly announcementExpiresAt?: string | null;
  },
  surface: AnnouncementSurface,
  nowMs: number = Date.now(),
): boolean {
  if (!settings.announcementBanner?.trim()) {
    return false;
  }
  if (settings.announcementExpiresAt) {
    const expMs = Date.parse(settings.announcementExpiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return false;
    }
  }
  const audience = settings.announcementAudience ?? "all";
  if (audience === "all") return true;
  if (audience === "status_only") return surface === "status";
  return audience === surface;
}

function normalizeSignupAutoCodeAudience(
  value: unknown,
): SignupAutoCodeAudience {
  if (
    value === "all_signups" ||
    value === "allowed_domains" ||
    value === "beta_only"
  ) {
    return value;
  }
  return "beta_only";
}

function normalizeSignupAutoCodePrefix(value: unknown): string {
  if (typeof value !== "string") return "BETA";
  const cleaned = value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  return cleaned.length > 0 ? cleaned : "BETA";
}

export function mapSystemSettingsRow(row: SystemSettingsRow): SystemSettings {
  const durationRaw = row.signup_auto_code_duration_days;
  const durationDays =
    typeof durationRaw === "number" && Number.isFinite(durationRaw)
      ? Math.max(1, Math.min(365, Math.trunc(durationRaw)))
      : 7;
  const claimRaw = row.signup_auto_code_claim_window_days;
  const claimWindowDays =
    claimRaw === undefined
      ? 14
      : typeof claimRaw === "number" && Number.isFinite(claimRaw)
        ? Math.max(1, Math.min(365, Math.trunc(claimRaw)))
        : null;
  const maxIssuedRaw = row.signup_auto_code_max_issued;
  const maxIssued =
    typeof maxIssuedRaw === "number" && Number.isFinite(maxIssuedRaw)
      ? Math.max(1, Math.min(100_000, Math.trunc(maxIssuedRaw)))
      : null;

  return {
    maintenanceMode: Boolean(row.maintenance_mode),
    maintenanceScope: normalizeMaintenanceScope(row.maintenance_scope),
    maintenanceMessage: row.maintenance_message?.trim() || null,
    maintenanceStartsAt: toIsoOrNull(row.maintenance_starts_at),
    maintenanceEndsAt: toIsoOrNull(row.maintenance_ends_at),
    maintenanceAutoEnd: Boolean(row.maintenance_auto_end),
    maintenanceWarningSeconds: clampWarningSeconds(row.maintenance_warning_seconds),
    maintenanceRevokeSessions: Boolean(row.maintenance_revoke_sessions),
    maintenanceSessionsRevokedAt: toIsoOrNull(row.maintenance_sessions_revoked_at),
    signupsPaused: Boolean(row.signups_paused),
    guestUploadsPaused: Boolean(row.guest_uploads_paused),
    workspaceWritesPaused: Boolean(row.workspace_writes_paused),
    apiKeysPaused: Boolean(row.api_keys_paused),
    nonCriticalEmailsPaused: Boolean(row.non_critical_emails_paused),
    powStrictMode: Boolean(row.pow_strict_mode),
    showPublicPricing: Boolean(row.show_public_pricing),
    showBillingIntervalToggle: Boolean(row.show_billing_interval_toggle),
    betaFeedbackEnabled: row.beta_feedback_enabled ?? true,
    accessCodesEnabled: row.access_codes_enabled ?? true,
    earlyAccessRequestsEnabled: row.early_access_requests_enabled ?? true,
    signupAutoCodeEnabled: Boolean(row.signup_auto_code_enabled),
    signupAutoCodeTier:
      row.signup_auto_code_tier === "team" ? "team" : "pro",
    signupAutoCodeDurationDays: durationDays,
    signupAutoCodePrefix: normalizeSignupAutoCodePrefix(
      row.signup_auto_code_prefix,
    ),
    signupAutoCodeAudience: normalizeSignupAutoCodeAudience(
      row.signup_auto_code_audience,
    ),
    signupAutoCodeAllowedDomains: Array.isArray(
      row.signup_auto_code_allowed_domains,
    )
      ? row.signup_auto_code_allowed_domains
          .map((d) => String(d).trim().toLowerCase().replace(/^@+/, ""))
          .filter(Boolean)
      : [],
    signupAutoCodeClaimWindowDays: claimWindowDays,
    signupAutoCodeMaxIssued: maxIssued,
    signupAutoCodeSkipOrgInvites:
      row.signup_auto_code_skip_org_invites ?? true,
    announcementBanner: row.announcement_banner?.trim() || null,
    announcementLevel: normalizeAnnouncementLevel(row.announcement_level),
    announcementAudience: normalizeAnnouncementAudience(row.announcement_audience),
    announcementCtaLabel: row.announcement_cta_label?.trim() || null,
    announcementCtaHref: sanitizeAnnouncementCtaHref(row.announcement_cta_href),
    announcementExpiresAt: toIsoOrNull(row.announcement_expires_at),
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
    draft.maintenance_starts_at !== undefined
      ? draft.maintenance_starts_at
      : draft.maintenance_mode === true
        ? live.maintenanceStartsAt
        : draft.maintenance_mode === false
          ? null
          : live.maintenanceStartsAt;

  return {
    ...live,
    maintenanceMode,
    maintenanceScope:
      draft.maintenance_scope !== undefined
        ? normalizeMaintenanceScope(draft.maintenance_scope)
        : live.maintenanceScope,
    maintenanceMessage:
      draft.maintenance_message !== undefined
        ? (draft.maintenance_message?.trim() || null)
        : live.maintenanceMessage,
    maintenanceStartsAt,
    maintenanceEndsAt:
      draft.maintenance_ends_at !== undefined
        ? draft.maintenance_ends_at
        : draft.maintenance_mode === false
          ? null
          : live.maintenanceEndsAt,
    maintenanceAutoEnd:
      draft.maintenance_auto_end !== undefined
        ? Boolean(draft.maintenance_auto_end)
        : live.maintenanceAutoEnd,
    maintenanceWarningSeconds:
      draft.maintenance_warning_seconds !== undefined
        ? clampWarningSeconds(draft.maintenance_warning_seconds)
        : live.maintenanceWarningSeconds,
    signupsPaused:
      draft.signups_paused !== undefined
        ? Boolean(draft.signups_paused)
        : live.signupsPaused,
    guestUploadsPaused:
      draft.guest_uploads_paused !== undefined
        ? Boolean(draft.guest_uploads_paused)
        : live.guestUploadsPaused,
    workspaceWritesPaused:
      draft.workspace_writes_paused !== undefined
        ? Boolean(draft.workspace_writes_paused)
        : live.workspaceWritesPaused,
    apiKeysPaused:
      draft.api_keys_paused !== undefined
        ? Boolean(draft.api_keys_paused)
        : live.apiKeysPaused,
    nonCriticalEmailsPaused:
      draft.non_critical_emails_paused !== undefined
        ? Boolean(draft.non_critical_emails_paused)
        : live.nonCriticalEmailsPaused,
    powStrictMode:
      draft.pow_strict_mode !== undefined
        ? Boolean(draft.pow_strict_mode)
        : live.powStrictMode,
    showPublicPricing:
      draft.show_public_pricing !== undefined
        ? Boolean(draft.show_public_pricing)
        : live.showPublicPricing,
    showBillingIntervalToggle:
      draft.show_billing_interval_toggle !== undefined
        ? Boolean(draft.show_billing_interval_toggle)
        : live.showBillingIntervalToggle,
    betaFeedbackEnabled:
      draft.beta_feedback_enabled !== undefined
        ? Boolean(draft.beta_feedback_enabled)
        : live.betaFeedbackEnabled,
    accessCodesEnabled:
      draft.access_codes_enabled !== undefined
        ? Boolean(draft.access_codes_enabled)
        : live.accessCodesEnabled,
    earlyAccessRequestsEnabled:
      draft.early_access_requests_enabled !== undefined
        ? Boolean(draft.early_access_requests_enabled)
        : live.earlyAccessRequestsEnabled,
    announcementBanner:
      draft.announcement_banner !== undefined
        ? (draft.announcement_banner?.trim() || null)
        : live.announcementBanner,
    announcementLevel:
      draft.announcement_level !== undefined
        ? normalizeAnnouncementLevel(draft.announcement_level)
        : live.announcementLevel,
    announcementAudience:
      draft.announcement_audience !== undefined
        ? normalizeAnnouncementAudience(draft.announcement_audience)
        : live.announcementAudience,
    announcementCtaLabel:
      draft.announcement_cta_label !== undefined
        ? (draft.announcement_cta_label?.trim() || null)
        : live.announcementCtaLabel,
    announcementCtaHref:
      draft.announcement_cta_href !== undefined
        ? sanitizeAnnouncementCtaHref(draft.announcement_cta_href)
        : live.announcementCtaHref,
    announcementExpiresAt:
      draft.announcement_expires_at !== undefined
        ? draft.announcement_expires_at
        : live.announcementExpiresAt,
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
      `SELECT ${SYSTEM_SETTINGS_COLUMNS_SQL}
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
    (pathname.startsWith("/api/auth/") &&
      !pathname.startsWith("/api/auth/signup")) ||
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

const RECIPIENT_HANDOFF_PATH_PATTERNS: readonly RegExp[] = [
  /^\/api\/transfers\/[^/]+\/(info|reveal|confirm-burn|ack|attest|attestation|otp\/request|decrypt-inbound)$/,
  /^\/api\/rooms\/[^/]+\/(info|access)$/,
  /^\/api\/rooms\/[^/]+\/items\/[^/]+\/download$/,
];

const PUBLIC_GUEST_EXCHANGE_PATH_PATTERNS: readonly RegExp[] = [
  /^\/api\/dropboxes\/[^/]+\/(public|init|complete|status)$/,
  /^\/api\/rooms\/[^/]+\/items\/(init|note|[^/]+\/complete)$/,
];

function isRecipientHandoffPath(pathname: string): boolean {
  return RECIPIENT_HANDOFF_PATH_PATTERNS.some((re) => re.test(pathname));
}

function isPublicExchangeOrUtilityApiPath(pathname: string): boolean {
  if (isRecipientHandoffPath(pathname)) {
    return true;
  }
  if (PUBLIC_GUEST_EXCHANGE_PATH_PATTERNS.some((re) => re.test(pathname))) {
    return true;
  }
  return (
    pathname === "/api/security/pow-challenge" ||
    pathname === "/api/abuse/report" ||
    pathname === "/api/settings/branding" ||
    pathname.startsWith("/api/well-known/")
  );
}

/**
 * Evaluates whether a request path and HTTP method should be blocked under the active
 * maintenance scope (`full`, `read_only`, or `workspace_only`).
 */
export function isRequestBlockedByMaintenance(
  pathname: string,
  method: string,
  scope: MaintenanceScope,
): boolean {
  if (isMaintenanceExemptPath(pathname)) {
    return false;
  }
  if (scope === "full") {
    return true;
  }

  const upperMethod = method.toUpperCase();
  if (scope === "read_only") {
    if (
      upperMethod === "GET" ||
      upperMethod === "HEAD" ||
      upperMethod === "OPTIONS"
    ) {
      return false;
    }
    if (pathname.startsWith("/api/")) {
      return !isRecipientHandoffPath(pathname);
    }
    return false;
  }

  // scope === "workspace_only"
  if (pathname === "/app" || pathname.startsWith("/app/")) {
    return true;
  }
  if (pathname.startsWith("/api/")) {
    return !isPublicExchangeOrUtilityApiPath(pathname);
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

function formatUtcEta(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return `${new Date(ms).toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

/**
 * Renders a self-contained Crisp Light maintenance page honoring strict nonce CSP
 * (zero inline style attributes and zero inline scripts).
 */
export function renderMaintenanceHtml(
  message: string | null,
  nonce: string,
  options?: { isSandbox?: boolean; endsAt?: string | null; scope?: MaintenanceScope },
): string {
  const isSandbox = Boolean(options?.isSandbox);
  const safeBody = escapeHtml(
    message?.trim() ||
      "Gateward is undergoing scheduled maintenance. Please check back shortly.",
  );
  const etaText = formatUtcEta(options?.endsAt);
  const etaHtml = etaText
    ? `<p class="eta">Estimated return: <span class="eta-time">${escapeHtml(etaText)}</span></p>`
    : "";
  const headingText =
    options?.scope === "workspace_only"
      ? "Workspace is temporarily paused for maintenance"
      : "Gateward is temporarily unavailable";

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
      max-width: 500px;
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
      margin: 0 0 16px 0;
      font-size: 14px;
      line-height: 1.6;
      color: #475569;
    }
    .eta {
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      color: #334155;
      margin-bottom: 18px;
    }
    .eta-time {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 600;
      color: #0A2540;
    }
    .footer {
      border-top: 1px solid #E2E8F0;
      padding-top: 16px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-size: 12px;
      color: #64748B;
    }
    .links {
      display: flex;
      align-items: center;
      gap: 14px;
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
    <h1>${headingText}</h1>
    <p>${safeBody}</p>
    ${etaHtml}
    <div class="footer">
      <span>Existing links &amp; keys remain untouched.</span>
      <div class="links">
        <a href="/status">System status</a>
        <a href="/login">Operator sign in</a>
      </div>
    </div>
  </main>
</body>
</html>`;
}
