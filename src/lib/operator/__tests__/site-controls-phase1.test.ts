import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  DEFAULT_SYSTEM_SETTINGS,
  getMaintenanceState,
  isAnnouncementActive,
  mergeSettingsWithSandbox,
  renderMaintenanceHtml,
  sanitizeAnnouncementCtaHref,
  type SystemSettings,
} from "@/lib/operator/settings";
import {
  operatorRevokeAllSessionsSchema,
  updateSystemSettingsSchema,
} from "@/lib/operator/validation";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  enforceUserRateLimitMock: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getCurrentSession: mocks.getCurrentSessionMock,
  };
});

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: mocks.insertGovernanceAuditEventMock,
}));

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceUserRateLimit: mocks.enforceUserRateLimitMock,
  };
});

import { PATCH as settingsPatch } from "@/app/api/operator/settings/route";
import { revokeAllNonOperatorSessionsAction } from "@/lib/operator/service";

const OP_ID = "11111111-1111-4111-8111-111111111111";

function makeOperatorSession(options?: {
  stepUp?: boolean;
}): AuthenticatedSession {
  const future = new Date(Date.now() + 15 * 60_000).toISOString();
  return {
    sessionId: "sess-site-controls-p1",
    operatorUnlockedUntil: future,
    operatorStepUpUntil: options?.stepUp ? future : null,
    user: {
      id: OP_ID,
      email: "ops@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: "team",
      emailVerifiedAt: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  };
}

describe("Site Controls & Maintenance Phase 1", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    mocks.queryMock.mockResolvedValue({ rows: [] });
    mocks.enforceUserRateLimitMock.mockResolvedValue(null);
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: false }),
    );
  });

  it("computes scheduled -> countdown -> active -> auto-end maintenance states accurately", () => {
    const t0 = Date.parse("2026-12-07T12:00:00.000Z");
    const startsAt = "2026-12-07T13:00:00.000Z";
    const endsAt = "2026-12-07T14:00:00.000Z";

    expect(
      getMaintenanceState(
        {
          maintenanceMode: true,
          maintenanceStartsAt: startsAt,
          maintenanceEndsAt: endsAt,
          maintenanceAutoEnd: true,
          maintenanceWarningSeconds: 300,
        },
        t0,
      ),
    ).toBe("scheduled");

    // 4 minutes before start -> inside 300s warning window -> countdown
    expect(
      getMaintenanceState(
        {
          maintenanceMode: true,
          maintenanceStartsAt: startsAt,
          maintenanceEndsAt: endsAt,
          maintenanceAutoEnd: true,
          maintenanceWarningSeconds: 300,
        },
        Date.parse("2026-12-07T12:56:00.000Z"),
      ),
    ).toBe("countdown");

    // At or after startsAt -> active
    expect(
      getMaintenanceState(
        {
          maintenanceMode: true,
          maintenanceStartsAt: startsAt,
          maintenanceEndsAt: endsAt,
          maintenanceAutoEnd: true,
          maintenanceWarningSeconds: 300,
        },
        Date.parse("2026-12-07T13:00:00.000Z"),
      ),
    ).toBe("active");

    // At endsAt with maintenanceAutoEnd -> off
    expect(
      getMaintenanceState(
        {
          maintenanceMode: true,
          maintenanceStartsAt: startsAt,
          maintenanceEndsAt: endsAt,
          maintenanceAutoEnd: true,
          maintenanceWarningSeconds: 300,
        },
        Date.parse("2026-12-07T14:00:00.000Z"),
      ),
    ).toBe("off");

    // Without auto-end, stays active even past endsAt
    expect(
      getMaintenanceState(
        {
          maintenanceMode: true,
          maintenanceStartsAt: startsAt,
          maintenanceEndsAt: endsAt,
          maintenanceAutoEnd: false,
          maintenanceWarningSeconds: 300,
        },
        Date.parse("2026-12-07T14:05:00.000Z"),
      ),
    ).toBe("active");
  });

  it("sanitizes announcement CTA hrefs and filters banners by audience and expiry", () => {
    expect(sanitizeAnnouncementCtaHref("/status")).toBe("/status");
    expect(sanitizeAnnouncementCtaHref("https://status.gateward.dev/inc")).toBe(
      "https://status.gateward.dev/inc",
    );
    expect(sanitizeAnnouncementCtaHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeAnnouncementCtaHref("data:text/html,hi")).toBeNull();
    expect(sanitizeAnnouncementCtaHref("//evil.example")).toBeNull();
    expect(sanitizeAnnouncementCtaHref("http://insecure.example")).toBeNull();

    const nowMs = Date.parse("2026-12-07T12:00:00.000Z");
    expect(
      isAnnouncementActive(
        {
          announcementBanner: "Workspace upgrade tonight",
          announcementAudience: "workspace",
          announcementExpiresAt: "2026-12-07T18:00:00.000Z",
        },
        "workspace",
        nowMs,
      ),
    ).toBe(true);
    expect(
      isAnnouncementActive(
        {
          announcementBanner: "Workspace upgrade tonight",
          announcementAudience: "workspace",
          announcementExpiresAt: "2026-12-07T18:00:00.000Z",
        },
        "public",
        nowMs,
      ),
    ).toBe(false);
    expect(
      isAnnouncementActive(
        {
          announcementBanner: "Expired banner",
          announcementAudience: "all",
          announcementExpiresAt: "2026-12-07T11:59:59.000Z",
        },
        "public",
        nowMs,
      ),
    ).toBe(false);
    expect(
      isAnnouncementActive(
        {
          announcementBanner: "Status notice",
          announcementAudience: "status_only",
        },
        "status",
        nowMs,
      ),
    ).toBe(true);
  });

  it("merges extended sandbox draft settings cleanly and renders ETA-aware maintenance HTML", () => {
    const live: SystemSettings = { ...DEFAULT_SYSTEM_SETTINGS };
    const merged = mergeSettingsWithSandbox(live, {
      maintenance_mode: true,
      maintenance_scope: "workspace_only",
      maintenance_starts_at: "2026-12-07T15:00:00.000Z",
      maintenance_ends_at: "2026-12-07T16:30:00.000Z",
      maintenance_auto_end: true,
      workspace_writes_paused: true,
      api_keys_paused: true,
      pow_strict_mode: true,
      announcement_banner: "Draft maintenance notice",
      announcement_audience: "workspace",
      announcement_cta_label: "View status",
      announcement_cta_href: "/status",
    });

    expect(live.maintenanceScope).toBe("full");
    expect(live.workspaceWritesPaused).toBe(false);
    expect(live.showPublicPricing).toBe(false);
    expect(live.showBillingIntervalToggle).toBe(false);
    expect(live.betaFeedbackEnabled).toBe(true);
    expect(live.accessCodesEnabled).toBe(true);
    expect(live.earlyAccessRequestsEnabled).toBe(true);
    expect(live.signupAutoCodeEnabled).toBe(false);
    expect(live.signupAutoCodeTier).toBe("pro");
    expect(live.signupAutoCodeDurationDays).toBe(7);
    expect(live.signupAutoCodePrefix).toBe("BETA");
    expect(live.signupAutoCodeAudience).toBe("beta_only");
    expect(merged.maintenanceScope).toBe("workspace_only");
    expect(merged.maintenanceAutoEnd).toBe(true);
    expect(merged.workspaceWritesPaused).toBe(true);
    expect(merged.apiKeysPaused).toBe(true);
    expect(merged.powStrictMode).toBe(true);
    expect(merged.announcementAudience).toBe("workspace");
    expect(merged.announcementCtaHref).toBe("/status");

    const pricingMerged = mergeSettingsWithSandbox(live, {
      show_public_pricing: true,
      show_billing_interval_toggle: true,
      beta_feedback_enabled: false,
      access_codes_enabled: false,
      early_access_requests_enabled: false,
    });
    expect(pricingMerged.showPublicPricing).toBe(true);
    expect(pricingMerged.showBillingIntervalToggle).toBe(true);
    expect(pricingMerged.betaFeedbackEnabled).toBe(false);
    expect(pricingMerged.accessCodesEnabled).toBe(false);
    expect(pricingMerged.earlyAccessRequestsEnabled).toBe(false);

    const parsedPricing = updateSystemSettingsSchema.parse({
      show_public_pricing: true,
      show_billing_interval_toggle: false,
      beta_feedback_enabled: false,
      access_codes_enabled: true,
      early_access_requests_enabled: false,
      signup_auto_code_enabled: true,
      signup_auto_code_tier: "team",
      signup_auto_code_duration_days: 14,
      signup_auto_code_prefix: "pilot-9!",
      signup_auto_code_audience: "allowed_domains",
      signup_auto_code_allowed_domains: ["@Example.COM", "example.com"],
      signup_auto_code_claim_window_days: null,
      signup_auto_code_max_issued: 50,
      signup_auto_code_skip_org_invites: false,
    });
    expect(parsedPricing.signup_auto_code_enabled).toBe(true);
    expect(parsedPricing.signup_auto_code_prefix).toBe("PILOT9");
    expect(parsedPricing.signup_auto_code_allowed_domains).toEqual([
      "example.com",
    ]);
    expect(parsedPricing.signup_auto_code_claim_window_days).toBeNull();
    expect(parsedPricing.signup_auto_code_max_issued).toBe(50);
    expect(parsedPricing.show_public_pricing).toBe(true);
    expect(parsedPricing.show_billing_interval_toggle).toBe(false);
    expect(parsedPricing.beta_feedback_enabled).toBe(false);
    expect(parsedPricing.access_codes_enabled).toBe(true);
    expect(parsedPricing.early_access_requests_enabled).toBe(false);

    const html = renderMaintenanceHtml("Database upgrade in progress", "nonce-xyz", {
      scope: "workspace_only",
      endsAt: "2026-12-07T16:30:00.000Z",
    });
    expect(html).toContain('nonce="nonce-xyz"');
    expect(html).toContain("Workspace is temporarily paused for maintenance");
    expect(html).toContain("2026-12-07 16:30 UTC");
    expect(html).toContain('href="/status"');
    expect(html).not.toContain("style=");
  });

  it("validates scheduled windows, CTA URLs, and global session revocation payloads", () => {
    const startFuture = new Date(Date.now() + 3_600_000).toISOString();
    const endFuture = new Date(Date.now() + 7_200_000).toISOString();

    expect(
      updateSystemSettingsSchema.parse({
        maintenance_mode: true,
        maintenance_scope: "read_only",
        maintenance_starts_at: startFuture,
        maintenance_ends_at: endFuture,
        maintenance_auto_end: true,
        maintenance_warning_seconds: 600,
        workspace_writes_paused: true,
        api_keys_paused: false,
        non_critical_emails_paused: true,
        pow_strict_mode: true,
        announcement_audience: "public",
        announcement_cta_label: "Status page",
        announcement_cta_href: "/status",
      }),
    ).toMatchObject({
      maintenance_scope: "read_only",
      maintenance_auto_end: true,
      maintenance_warning_seconds: 600,
      workspace_writes_paused: true,
      pow_strict_mode: true,
      announcement_audience: "public",
      announcement_cta_href: "/status",
    });

    // ends_at <= starts_at rejected
    expect(() =>
      updateSystemSettingsSchema.parse({
        maintenance_mode: true,
        maintenance_starts_at: endFuture,
        maintenance_ends_at: startFuture,
      }),
    ).toThrow();

    // Unsafe CTA href rejected
    expect(() =>
      updateSystemSettingsSchema.parse({
        announcement_cta_href: "javascript:alert(1)",
      }),
    ).toThrow();

    expect(
      operatorRevokeAllSessionsSchema.parse({
        reason: "Emergency incident containment",
      }),
    ).toEqual({ reason: "Emergency incident containment" });
  });

  it("revokes non-operator sessions while protecting verified operator accounts and auditing", async () => {
    const txQueries: Array<{ sql: string; params: unknown[] }> = [];
    mocks.withTransactionMock.mockImplementationOnce(
      async (
        fn: (c: {
          query: (sql: string, params: unknown[]) => Promise<unknown>;
        }) => Promise<unknown>,
      ) =>
        fn({
          query: async (sql: string, params: unknown[]) => {
            txQueries.push({ sql, params });
            return { rowCount: 42, rows: [] };
          },
        }),
    );

    const res = await revokeAllNonOperatorSessionsAction({
      reason: "Suspected credential stuffing campaign",
      operatorUserId: OP_ID,
      ipHash: "iphash-op",
    });

    expect(res.revoked_count).toBe(42);
    expect(txQueries[0]?.sql).toContain("DELETE FROM sessions s");
    expect(txQueries[0]?.sql).toContain("LOWER(u.email) = ANY($1::text[])");
    expect(txQueries[0]?.params[0]).toEqual(["ops@gateward.dev"]);
    expect(txQueries[0]?.params[1]).toBe(OP_ID);
    expect(mocks.insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "operator.sessions_revoked_global",
        metadata: {
          sessions_revoked: 42,
          reason: "Suspected credential stuffing campaign",
        },
      }),
    );
  });

  it("requires step-up on new traffic gate mutations in PATCH /api/operator/settings", async () => {
    for (const body of [
      { workspace_writes_paused: true },
      { api_keys_paused: true },
      { non_critical_emails_paused: true },
      { pow_strict_mode: true },
      { maintenance_scope: "read_only" },
    ]) {
      const res = await settingsPatch(
        new Request("http://localhost:3000/api/operator/settings", {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
      );
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("STEP_UP_REQUIRED");
    }
  });

  it("keeps migration 0044 synced verbatim with schema.sql", () => {
    const migration0044 = fs.readFileSync(
      path.join(
        process.cwd(),
        "migrations",
        "0044_site_controls_and_maintenance.sql",
      ),
      "utf8",
    );
    const schemaSql = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "db", "schema.sql"),
      "utf8",
    );
    for (const token of [
      "maintenance_scope",
      "maintenance_ends_at",
      "maintenance_auto_end",
      "maintenance_warning_seconds",
      "workspace_writes_paused",
      "api_keys_paused",
      "non_critical_emails_paused",
      "pow_strict_mode",
      "announcement_audience",
      "announcement_cta_label",
      "announcement_cta_href",
      "announcement_expires_at",
      "operator.sessions_revoked_global",
    ]) {
      expect(migration0044).toContain(token);
      expect(schemaSql).toContain(token);
    }
  });
});
