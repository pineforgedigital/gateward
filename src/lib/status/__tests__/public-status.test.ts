import { afterEach, describe, expect, it, vi } from "vitest";
import { isMaintenanceExemptPath } from "@/lib/operator/settings";
import {
  clearPublicStatusCacheForTests,
  derivePublicStatusSnapshot,
  isEmailDeliveryConfigured,
  loadPublicStatusSnapshot,
} from "@/lib/status/public-status";

describe("Public status derivation and sanitization", () => {
  afterEach(() => {
    clearPublicStatusCacheForTests();
    vi.restoreAllMocks();
  });

  it("resolves all four components as operational when all signals are healthy", () => {
    const snapshot = derivePublicStatusSnapshot(
      {
        dbHealthy: true,
        storageHealthy: true,
        backgroundDeliveryHealthy: true,
        emailConfigured: true,
        maintenanceState: "off",
        maintenanceStartsAt: null,
        maintenanceMessage: null,
        announcementBanner: null,
        announcementLevel: "info",
      },
      Date.UTC(2026, 11, 3, 19, 0, 0),
    );

    expect(snapshot.overallState).toBe("operational");
    expect(snapshot.overallLabel).toBe("All systems operational");
    expect(snapshot.checkedAt).toBe("2026-12-03T19:00:00.000Z");
    expect(snapshot.components.map((c) => [c.id, c.state])).toEqual([
      ["web_app", "operational"],
      ["encrypted_storage", "operational"],
      ["background_delivery", "operational"],
      ["email", "operational"],
    ]);
  });

  it("reports unavailable/degraded states cleanly when storage, DB, queue, or email degrade", () => {
    const storageDown = derivePublicStatusSnapshot({
      dbHealthy: true,
      storageHealthy: false,
      backgroundDeliveryHealthy: true,
      emailConfigured: true,
      maintenanceState: "off",
      maintenanceStartsAt: null,
      maintenanceMessage: null,
      announcementBanner: null,
      announcementLevel: "info",
    });
    expect(storageDown.overallState).toBe("unavailable");
    expect(storageDown.overallLabel).toBe("Service disruption");
    expect(
      storageDown.components.find((c) => c.id === "encrypted_storage")?.state,
    ).toBe("unavailable");

    const queueDelayed = derivePublicStatusSnapshot({
      dbHealthy: true,
      storageHealthy: true,
      backgroundDeliveryHealthy: false,
      emailConfigured: false,
      maintenanceState: "off",
      maintenanceStartsAt: null,
      maintenanceMessage: null,
      announcementBanner: null,
      announcementLevel: "info",
    });
    expect(queueDelayed.overallState).toBe("degraded");
    expect(
      queueDelayed.components.find((c) => c.id === "background_delivery")?.state,
    ).toBe("degraded");
    expect(
      queueDelayed.components.find((c) => c.id === "email")?.state,
    ).toBe("degraded");
  });

  it("surfaces scheduled and active maintenance notices without exposing internal details", () => {
    const scheduled = derivePublicStatusSnapshot({
      dbHealthy: true,
      storageHealthy: true,
      backgroundDeliveryHealthy: true,
      emailConfigured: true,
      maintenanceState: "countdown",
      maintenanceStartsAt: "2026-12-04T02:00:00.000Z",
      maintenanceMessage: "  Database   upgrade   window  ",
      announcementBanner: null,
      announcementLevel: "info",
    });
    expect(scheduled.overallState).toBe("operational");
    expect(scheduled.maintenance).toEqual({
      state: "countdown",
      scope: "full",
      startsAt: "2026-12-04T02:00:00.000Z",
      endsAt: null,
      message: "Database upgrade window",
    });

    const active = derivePublicStatusSnapshot({
      dbHealthy: true,
      storageHealthy: true,
      backgroundDeliveryHealthy: true,
      emailConfigured: true,
      maintenanceState: "active",
      maintenanceStartsAt: null,
      maintenanceMessage: "Maintenance in progress",
      announcementBanner: null,
      announcementLevel: "warning",
    });
    expect(active.overallState).toBe("maintenance");
    expect(active.overallLabel).toBe("Scheduled maintenance in progress");
    expect(active.components.every((c) => c.state === "maintenance")).toBe(true);
  });

  it("keeps /status reachable during active maintenance", () => {
    expect(isMaintenanceExemptPath("/status")).toBe(true);
  });

  it("detects email configuration without exposing hostnames or credentials", () => {
    expect(
      isEmailDeliveryConfigured({
        NODE_ENV: "production",
        RESEND_API_KEY: "re_test_key",
      }),
    ).toBe(true);
    expect(
      isEmailDeliveryConfigured({
        NODE_ENV: "production",
        SMTP_HOST: "smtp.example.com",
      }),
    ).toBe(true);
    expect(
      isEmailDeliveryConfigured({
        NODE_ENV: "production",
      }),
    ).toBe(false);
  });

  it("never leaks internal DB/S3 error strings, hostnames, or stack traces from loadPublicStatusSnapshot", async () => {
    const db = await import("@/lib/db");
    const s3 = await import("@/lib/storage/s3");
    const settingsMod = await import("@/lib/operator/settings");

    vi.spyOn(settingsMod, "hasConfiguredDatabase").mockReturnValue(true);
    vi.spyOn(db, "query").mockRejectedValue(
      new Error("connect ECONNREFUSED 10.42.0.19:5432 secret-db-host"),
    );
    vi.spyOn(s3, "checkDefaultStorageHealth").mockRejectedValue(
      new Error("HeadBucket failed for gateward-prod-r2.internal"),
    );
    vi.spyOn(settingsMod, "getSystemSettings").mockRejectedValue(
      new Error("relation system_settings error at stack"),
    );

    const snapshot = await loadPublicStatusSnapshot();
    const serialized = JSON.stringify(snapshot);

    expect(snapshot.overallState).toBe("unavailable");
    expect(serialized).not.toContain("ECONNREFUSED");
    expect(serialized).not.toContain("10.42.0.19");
    expect(serialized).not.toContain("secret-db-host");
    expect(serialized).not.toContain("gateward-prod-r2");
    expect(serialized).not.toContain("HeadBucket");
    expect(serialized).not.toContain("system_settings");
  });

  it("keeps background delivery operational when failed jobs are older than 1 hour", async () => {
    const db = await import("@/lib/db");
    const s3 = await import("@/lib/storage/s3");
    const settingsMod = await import("@/lib/operator/settings");

    vi.spyOn(settingsMod, "hasConfiguredDatabase").mockReturnValue(true);
    const querySpy = vi.spyOn(db, "query").mockResolvedValue({
      rows: [{ has_stale_backlog: false }],
    } as never);
    vi.spyOn(s3, "checkDefaultStorageHealth").mockResolvedValue(true);
    vi.spyOn(settingsMod, "getSystemSettings").mockResolvedValue(
      settingsMod.DEFAULT_SYSTEM_SETTINGS,
    );

    const snapshot = await loadPublicStatusSnapshot();
    const bgComponent = snapshot.components.find(
      (c) => c.id === "background_delivery",
    );

    expect(bgComponent?.state).toBe("operational");
    expect(snapshot.overallState).toBe("operational");
    expect(querySpy).toHaveBeenCalledTimes(1);
    const sqlText = String(querySpy.mock.calls[0]?.[0] ?? "");
    expect(sqlText).toContain("updated_at >= NOW() - INTERVAL '1 hour'");
  });
});
