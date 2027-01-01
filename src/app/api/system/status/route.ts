import { resolveOperatorRequestContext } from "@/lib/operator/auth";
import {
  getMaintenanceState,
  getSystemSettings,
  isAnnouncementActive,
  mergeSettingsWithSandbox,
  revokeNonOperatorSessionsForMaintenance,
} from "@/lib/operator/settings";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const [liveSettings, opCtx] = await Promise.all([
    getSystemSettings(),
    resolveOperatorRequestContext(request),
  ]);

  let currentLive = liveSettings;
  const nowMs = Date.now();
  if (
    getMaintenanceState(currentLive, nowMs) === "active" &&
    currentLive.maintenanceRevokeSessions &&
    !currentLive.maintenanceSessionsRevokedAt
  ) {
    await revokeNonOperatorSessionsForMaintenance();
    currentLive = await getSystemSettings();
  }

  const isSandbox = Boolean(opCtx.isVerifiedOperator && opCtx.sandbox);
  const effectiveSettings = isSandbox
    ? mergeSettingsWithSandbox(currentLive, opCtx.sandbox?.draftSettings)
    : currentLive;

  const effectiveMaintenanceState = getMaintenanceState(
    effectiveSettings,
    nowMs,
  );
  const announcementActive = isAnnouncementActive(
    {
      announcementBanner: effectiveSettings.announcementBanner,
      announcementAudience: effectiveSettings.announcementAudience,
      announcementExpiresAt: effectiveSettings.announcementExpiresAt,
    },
    "public",
    nowMs,
  );

  const response = jsonNoStore(
    {
      maintenance_state: effectiveMaintenanceState,
      maintenance_scope: effectiveSettings.maintenanceScope,
      maintenance_starts_at: effectiveSettings.maintenanceStartsAt,
      maintenance_ends_at: effectiveSettings.maintenanceEndsAt,
      maintenance_message: effectiveSettings.maintenanceMessage,
      server_now: new Date(nowMs).toISOString(),
      workspace_writes_paused: effectiveSettings.workspaceWritesPaused,
      guest_uploads_paused: effectiveSettings.guestUploadsPaused,
      signups_paused: effectiveSettings.signupsPaused,
      announcement_banner: announcementActive
        ? effectiveSettings.announcementBanner
        : null,
      announcement_level: announcementActive
        ? effectiveSettings.announcementLevel
        : null,
      announcement_audience:
        opCtx.isVerifiedOperator || announcementActive
          ? effectiveSettings.announcementAudience
          : null,
      announcement_cta_label: announcementActive
        ? effectiveSettings.announcementCtaLabel
        : null,
      announcement_cta_href: announcementActive
        ? effectiveSettings.announcementCtaHref
        : null,
      is_operator: opCtx.isVerifiedOperator,
      is_sandbox: isSandbox,
    },
    200,
  );
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
