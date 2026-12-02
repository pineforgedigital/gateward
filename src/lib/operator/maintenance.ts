export type MaintenanceState = "off" | "countdown" | "active";

/**
 * Computes whether maintenance mode is off, in its pre-lockout warning countdown,
 * or actively enforcing HTTP 503.
 */
export function getMaintenanceState(
  settings: {
    readonly maintenanceMode: boolean;
    readonly maintenanceStartsAt: string | null;
  },
  nowMs: number = Date.now(),
): MaintenanceState {
  if (!settings.maintenanceMode) {
    return "off";
  }
  if (!settings.maintenanceStartsAt) {
    return "active";
  }
  const startsMs = Date.parse(settings.maintenanceStartsAt);
  if (!Number.isFinite(startsMs) || nowMs >= startsMs) {
    return "active";
  }
  return "countdown";
}
