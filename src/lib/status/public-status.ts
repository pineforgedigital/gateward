import { query } from "@/lib/db";
import {
  resolveResendApiConfig,
  resolveSmtpConfig,
} from "@/lib/email/mailer";
import {
  DEFAULT_SYSTEM_SETTINGS,
  getMaintenanceState,
  getSystemSettings,
  hasConfiguredDatabase,
  isAnnouncementActive,
  type AnnouncementLevel,
  type MaintenanceScope,
  type MaintenanceState,
} from "@/lib/operator/settings";
import { checkDefaultStorageHealth } from "@/lib/storage/s3";

export type PublicComponentState =
  | "operational"
  | "degraded"
  | "maintenance"
  | "unavailable";

export type PublicComponentId =
  | "web_app"
  | "encrypted_storage"
  | "background_delivery"
  | "email";

export interface PublicStatusComponent {
  readonly id: PublicComponentId;
  readonly name: string;
  readonly description: string;
  readonly state: PublicComponentState;
  readonly summary: string;
}

export interface PublicMaintenanceNotice {
  readonly state: MaintenanceState;
  readonly scope: MaintenanceScope;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly message: string | null;
}

export interface PublicAnnouncementNotice {
  readonly message: string;
  readonly level: AnnouncementLevel;
  readonly ctaLabel: string | null;
  readonly ctaHref: string | null;
}

export interface PublicPausedControlsNotice {
  readonly signupsPaused: boolean;
  readonly guestUploadsPaused: boolean;
  readonly workspaceWritesPaused: boolean;
}

export interface PublicStatusSnapshot {
  readonly overallState: PublicComponentState;
  readonly overallLabel: string;
  readonly checkedAt: string;
  readonly components: readonly PublicStatusComponent[];
  readonly maintenance: PublicMaintenanceNotice;
  readonly announcement: PublicAnnouncementNotice | null;
  readonly pausedControls: PublicPausedControlsNotice;
}

export interface PublicStatusSignals {
  readonly dbHealthy: boolean;
  readonly storageHealthy: boolean;
  readonly backgroundDeliveryHealthy: boolean;
  readonly emailConfigured: boolean;
  readonly maintenanceState: MaintenanceState;
  readonly maintenanceScope?: MaintenanceScope;
  readonly maintenanceStartsAt: string | null;
  readonly maintenanceEndsAt?: string | null;
  readonly maintenanceMessage: string | null;
  readonly announcementBanner: string | null;
  readonly announcementLevel: AnnouncementLevel;
  readonly announcementCtaLabel?: string | null;
  readonly announcementCtaHref?: string | null;
  readonly signupsPaused?: boolean;
  readonly guestUploadsPaused?: boolean;
  readonly workspaceWritesPaused?: boolean;
}

const STATUS_DB_TIMEOUT_MS = 3_000;
const STALE_JOB_LAG_MINUTES = 15;
const PUBLIC_STATUS_CACHE_TTL_MS = 15_000;
const MAX_PUBLIC_NOTICE_CHARS = 500;

interface PublicStatusCacheEntry {
  readonly snapshot: PublicStatusSnapshot;
  readonly expiresAtMs: number;
}

declare global {
  var __gatewardPublicStatusCache: PublicStatusCacheEntry | undefined;
}

function sanitizePublicNoticeText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_PUBLIC_NOTICE_CHARS);
}

/**
 * Purely derives strictly sanitized public status state from normalized
 * boolean/enum signals without exposing internal errors, counts, or hosts.
 */
export function derivePublicStatusSnapshot(
  signals: PublicStatusSignals,
  nowMs: number = Date.now(),
): PublicStatusSnapshot {
  const scope = signals.maintenanceScope ?? "full";
  const inMaintenance = signals.maintenanceState === "active";
  const inFullMaintenance = inMaintenance && scope === "full";
  const inReadOnlyMaintenance = inMaintenance && scope === "read_only";
  const inWorkspaceMaintenance = inMaintenance && scope === "workspace_only";

  const webAppState: PublicComponentState = inMaintenance
    ? "maintenance"
    : signals.dbHealthy
      ? "operational"
      : "degraded";
  const webAppSummary = inFullMaintenance
    ? "Scheduled maintenance is currently in progress."
    : inReadOnlyMaintenance
      ? "Read-only maintenance is in progress. Viewing and downloading existing links remain available; new uploads and changes are paused."
      : inWorkspaceMaintenance
        ? "Signed-in workspace tools are temporarily offline for maintenance; public recipient links remain available."
        : signals.dbHealthy
          ? "Web application and zero-knowledge transfer endpoints are responding normally."
          : "Core application connectivity is currently degraded.";

  const storageState: PublicComponentState = !signals.storageHealthy
    ? "unavailable"
    : inFullMaintenance || inReadOnlyMaintenance
      ? "maintenance"
      : "operational";
  const storageSummary = !signals.storageHealthy
    ? "Encrypted object storage is currently unreachable."
    : inFullMaintenance
      ? "Encrypted object storage access is paused during scheduled maintenance."
      : inReadOnlyMaintenance
        ? "Existing ciphertext downloads remain available; new uploads are temporarily paused."
        : "Encrypted file and secret storage is operating normally.";

  const bgState: PublicComponentState = !signals.dbHealthy
    ? "degraded"
    : !signals.backgroundDeliveryHealthy
      ? "degraded"
      : inFullMaintenance
        ? "maintenance"
        : "operational";
  const bgSummary = !signals.dbHealthy
    ? "Background delivery status cannot be confirmed while core connectivity is degraded."
    : !signals.backgroundDeliveryHealthy
      ? "Background delivery and scheduled cleanup tasks are experiencing a delay."
      : inFullMaintenance
        ? "Background delivery tasks are paused during scheduled maintenance."
        : "Background delivery, reminders, and automatic expiration sweeps are running normally.";

  const emailState: PublicComponentState = !signals.emailConfigured
    ? "degraded"
    : inFullMaintenance
      ? "maintenance"
      : "operational";
  const emailSummary = !signals.emailConfigured
    ? "Outbound email delivery is not configured in this environment."
    : inFullMaintenance
      ? "Outbound email notifications may be delayed during scheduled maintenance."
      : "Verification codes and notification emails are operating normally.";

  const components: readonly PublicStatusComponent[] = [
    {
      id: "web_app",
      name: "Web App",
      description: "Encrypted send, reveal, file requests, and client rooms",
      state: webAppState,
      summary: webAppSummary,
    },
    {
      id: "encrypted_storage",
      name: "Encrypted Storage",
      description: "Zero-knowledge ciphertext upload and download storage",
      state: storageState,
      summary: storageSummary,
    },
    {
      id: "background_delivery",
      name: "Background Delivery",
      description: "Expiration sweeps, reminders, and webhook dispatch",
      state: bgState,
      summary: bgSummary,
    },
    {
      id: "email",
      name: "Email",
      description: "One-time verification codes and transfer notifications",
      state: emailState,
      summary: emailSummary,
    },
  ];

  let overallState: PublicComponentState = "operational";
  let overallLabel = "All systems operational";

  if (inMaintenance) {
    overallState = "maintenance";
    overallLabel = inReadOnlyMaintenance
      ? "Read-only maintenance in progress"
      : inWorkspaceMaintenance
        ? "Workspace maintenance in progress"
        : "Scheduled maintenance in progress";
  } else if (components.some((c) => c.state === "unavailable")) {
    overallState = "unavailable";
    overallLabel = "Service disruption";
  } else if (components.some((c) => c.state === "degraded")) {
    overallState = "degraded";
    overallLabel = "Partial service degradation";
  }

  const sanitizedAnnouncement = sanitizePublicNoticeText(
    signals.announcementBanner,
  );

  return {
    overallState,
    overallLabel,
    checkedAt: new Date(nowMs).toISOString(),
    components,
    maintenance: {
      state: signals.maintenanceState,
      scope,
      startsAt:
        signals.maintenanceState === "countdown" ||
        signals.maintenanceState === "scheduled"
          ? signals.maintenanceStartsAt
          : null,
      endsAt: signals.maintenanceEndsAt ?? null,
      message: sanitizePublicNoticeText(signals.maintenanceMessage),
    },
    announcement: sanitizedAnnouncement
      ? {
          message: sanitizedAnnouncement,
          level: signals.announcementLevel,
          ctaLabel: sanitizePublicNoticeText(signals.announcementCtaLabel),
          ctaHref: signals.announcementCtaHref ?? null,
        }
      : null,
    pausedControls: {
      signupsPaused: Boolean(signals.signupsPaused),
      guestUploadsPaused: Boolean(signals.guestUploadsPaused),
      workspaceWritesPaused: Boolean(signals.workspaceWritesPaused),
    },
  };
}

export function isEmailDeliveryConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (resolveResendApiConfig(env) !== null) {
    return true;
  }
  const smtp = resolveSmtpConfig(env);
  if (env.SMTP_HOST?.trim()) {
    return Boolean(smtp.host);
  }
  return env.NODE_ENV !== "production";
}

async function probeDatabaseAndQueueHealth(): Promise<{
  dbHealthy: boolean;
  backgroundDeliveryHealthy: boolean;
}> {
  if (!hasConfiguredDatabase()) {
    return { dbHealthy: false, backgroundDeliveryHealthy: false };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Status DB check timed out.")),
        STATUS_DB_TIMEOUT_MS,
      );
    });

    const res = await Promise.race([
      query<{ has_stale_backlog: boolean }>(
        `SELECT EXISTS (
           SELECT 1
           FROM background_jobs
           WHERE (
             status = 'pending'
             AND run_at < NOW() - ($1::int * INTERVAL '1 minute')
           )
           OR (
             status = 'failed'
             AND run_at < NOW() - ($1::int * INTERVAL '1 minute')
             AND updated_at >= NOW() - INTERVAL '1 hour'
           )
         ) AS has_stale_backlog`,
        [STALE_JOB_LAG_MINUTES],
      ),
      timeoutPromise,
    ]);

    const hasStaleBacklog = Boolean(res.rows[0]?.has_stale_backlog);
    return {
      dbHealthy: true,
      backgroundDeliveryHealthy: !hasStaleBacklog,
    };
  } catch {
    return { dbHealthy: false, backgroundDeliveryHealthy: false };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function clearPublicStatusCacheForTests(): void {
  globalThis.__gatewardPublicStatusCache = undefined;
}

/**
 * Loads the cached (15s) public status snapshot for `/status`.
 * Strictly suppresses internal errors, DB/S3 details, and hostnames.
 */
export async function loadPublicStatusSnapshot(): Promise<PublicStatusSnapshot> {
  const nowMs = Date.now();
  const cached = globalThis.__gatewardPublicStatusCache;
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.snapshot;
  }

  const [dbAndQueue, storageHealthy, settings] = await Promise.all([
    probeDatabaseAndQueueHealth(),
    checkDefaultStorageHealth().catch(() => false),
    getSystemSettings().catch(() => DEFAULT_SYSTEM_SETTINGS),
  ]);

  const maintenanceState = getMaintenanceState(settings, nowMs);
  const showAnnouncement = isAnnouncementActive(settings, "status", nowMs);
  const snapshot = derivePublicStatusSnapshot(
    {
      dbHealthy: dbAndQueue.dbHealthy,
      storageHealthy,
      backgroundDeliveryHealthy: dbAndQueue.backgroundDeliveryHealthy,
      emailConfigured: isEmailDeliveryConfigured(),
      maintenanceState,
      maintenanceScope: settings.maintenanceScope,
      maintenanceStartsAt: settings.maintenanceStartsAt,
      maintenanceEndsAt: settings.maintenanceEndsAt,
      maintenanceMessage: settings.maintenanceMessage,
      announcementBanner: showAnnouncement ? settings.announcementBanner : null,
      announcementLevel: settings.announcementLevel,
      announcementCtaLabel: showAnnouncement ? settings.announcementCtaLabel : null,
      announcementCtaHref: showAnnouncement ? settings.announcementCtaHref : null,
      signupsPaused: settings.signupsPaused,
      guestUploadsPaused: settings.guestUploadsPaused,
      workspaceWritesPaused: settings.workspaceWritesPaused,
    },
    nowMs,
  );

  globalThis.__gatewardPublicStatusCache = {
    snapshot,
    expiresAtMs: nowMs + PUBLIC_STATUS_CACHE_TTL_MS,
  };

  return snapshot;
}
