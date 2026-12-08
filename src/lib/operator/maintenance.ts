export const MAINTENANCE_SCOPES = ["full", "read_only", "workspace_only"] as const;
export type MaintenanceScope = (typeof MAINTENANCE_SCOPES)[number];

export const DEFAULT_MAINTENANCE_WARNING_SECONDS = 300;

export type MaintenanceState = "off" | "scheduled" | "countdown" | "active";

/**
 * Computes whether maintenance mode is off, scheduled ahead of the warning window,
 * inside the pre-lockout warning countdown, or actively enforcing maintenance.
 */
export function getMaintenanceState(
  settings: {
    readonly maintenanceMode: boolean;
    readonly maintenanceStartsAt: string | null;
    readonly maintenanceEndsAt?: string | null;
    readonly maintenanceAutoEnd?: boolean;
    readonly maintenanceWarningSeconds?: number;
  },
  nowMs: number = Date.now(),
): MaintenanceState {
  if (!settings.maintenanceMode) {
    return "off";
  }

  if (settings.maintenanceAutoEnd && settings.maintenanceEndsAt) {
    const endsMs = Date.parse(settings.maintenanceEndsAt);
    if (Number.isFinite(endsMs) && nowMs >= endsMs) {
      return "off";
    }
  }

  if (!settings.maintenanceStartsAt) {
    return "active";
  }

  const startsMs = Date.parse(settings.maintenanceStartsAt);
  if (!Number.isFinite(startsMs) || nowMs >= startsMs) {
    return "active";
  }

  const rawWarning =
    typeof settings.maintenanceWarningSeconds === "number" &&
    Number.isFinite(settings.maintenanceWarningSeconds)
      ? Math.trunc(settings.maintenanceWarningSeconds)
      : DEFAULT_MAINTENANCE_WARNING_SECONDS;
  const warningSec = Math.max(0, Math.min(3600, rawWarning));

  return startsMs - nowMs <= warningSec * 1000 ? "countdown" : "scheduled";
}
