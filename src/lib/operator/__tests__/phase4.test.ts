import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  DEFAULT_SYSTEM_SETTINGS,
  getMaintenanceState,
  mergeSettingsWithSandbox,
  renderMaintenanceHtml,
  type SystemSettings,
} from "@/lib/operator/settings";
import {
  operatorSandboxPublishSchema,
  operatorSandboxUpsertSchema,
  operatorUnlockSchema,
  updateSystemSettingsSchema,
} from "@/lib/operator/validation";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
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

import { POST as sandboxExitPost } from "@/app/api/operator/sandbox/exit/route";
import { POST as sandboxPublishPost } from "@/app/api/operator/sandbox/publish/route";
import {
  GET as sandboxGet,
  PUT as sandboxPut,
} from "@/app/api/operator/sandbox/route";
import { POST as unlockPost } from "@/app/api/operator/unlock/route";
import { GET as unlockStatusGet } from "@/app/api/operator/unlock/status/route";
import * as sandboxModule from "@/lib/operator/sandbox";
import * as settingsModule from "@/lib/operator/settings";
import * as rateLimitModule from "@/lib/security/rate-limit";

function makeMemberSession(
  overrides?: Partial<AuthenticatedSession["user"]> & {
    operatorUnlockedUntil?: string | null;
  },
): AuthenticatedSession {
  return {
    sessionId: "sess-p4-member",
    operatorUnlockedUntil: overrides?.operatorUnlockedUntil ?? null,
    user: {
      id: "44444444-4444-4444-8444-444444444444",
      email: overrides?.email ?? "member@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: overrides?.planTier ?? "free",
      emailVerifiedAt:
        overrides?.emailVerifiedAt === undefined
          ? "2026-11-30T10:00:00.000Z"
          : overrides.emailVerifiedAt,
      createdAt: "2026-11-30T09:00:00.000Z",
    },
  };
}

describe("Operator Phase 4 maintenance state transitions & sandbox isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes getMaintenanceState across off -> countdown -> active transitions", () => {
    const t0 = Date.parse("2026-12-02T12:00:00.000Z");

    expect(
      getMaintenanceState(
        { maintenanceMode: false, maintenanceStartsAt: "2026-12-02T12:00:30.000Z" },
        t0,
      ),
    ).toBe("off");

    // Null maintenanceStartsAt engages hard lockout immediately
    expect(
      getMaintenanceState(
        { maintenanceMode: true, maintenanceStartsAt: null },
        t0,
      ),
    ).toBe("active");

    // Future maintenanceStartsAt is in countdown state
    expect(
      getMaintenanceState(
        { maintenanceMode: true, maintenanceStartsAt: "2026-12-02T12:00:30.000Z" },
        t0,
      ),
    ).toBe("countdown");

    // Exact boundary or later transitions to active
    expect(
      getMaintenanceState(
        { maintenanceMode: true, maintenanceStartsAt: "2026-12-02T12:00:30.000Z" },
        Date.parse("2026-12-02T12:00:30.000Z"),
      ),
    ).toBe("active");
    expect(
      getMaintenanceState(
        { maintenanceMode: true, maintenanceStartsAt: "2026-12-02T12:00:30.000Z" },
        Date.parse("2026-12-02T12:01:00.000Z"),
      ),
    ).toBe("active");
  });

  it("merges sandbox draft overrides in memory without mutating live settings", () => {
    const live: SystemSettings = {
      ...DEFAULT_SYSTEM_SETTINGS,
      maintenanceMode: false,
      signupsPaused: false,
      announcementBanner: null,
      announcementLevel: "info",
    };
    const liveSnapshot = { ...live };

    const merged = mergeSettingsWithSandbox(live, {
      maintenance_mode: true,
      maintenance_starts_at: "2026-12-02T12:05:00.000Z",
      maintenance_message: "Sandbox upgrade check",
      signups_paused: true,
      announcement_banner: "Private sandbox notice",
      announcement_level: "warning",
    });

    expect(live).toEqual(liveSnapshot);
    expect(merged.maintenanceMode).toBe(true);
    expect(merged.maintenanceStartsAt).toBe("2026-12-02T12:05:00.000Z");
    expect(merged.maintenanceMessage).toBe("Sandbox upgrade check");
    expect(merged.signupsPaused).toBe(true);
    expect(merged.guestUploadsPaused).toBe(false);
    expect(merged.announcementBanner).toBe("Private sandbox notice");
    expect(merged.announcementLevel).toBe("warning");
  });

  it("renders nonced sandbox 503 HTML with operator-only notice and CSP-safe exit form", () => {
    const liveHtml = renderMaintenanceHtml("System offline", "nonce-123");
    expect(liveHtml).toContain('nonce="nonce-123"');
    expect(liveHtml).not.toContain("SANDBOX PREVIEW");
    expect(liveHtml).not.toContain("/api/operator/sandbox/exit");

    const sandboxHtml = renderMaintenanceHtml("Sandbox test lockout", "nonce-456", {
      isSandbox: true,
    });
    expect(sandboxHtml).toContain('nonce="nonce-456"');
    expect(sandboxHtml).toContain("SANDBOX PREVIEW — Only visible to you");
    expect(sandboxHtml).toContain(
      '<form method="POST" action="/api/operator/sandbox/exit">',
    );
    expect(sandboxHtml).not.toContain("style=");
  });

  it("validates countdown_seconds, unlock verifier, and sandbox upsert/publish schemas", () => {
    expect(
      updateSystemSettingsSchema.parse({
        maintenance_mode: true,
        countdown_seconds: 30,
        maintenance_revoke_sessions: true,
      }),
    ).toMatchObject({
      maintenance_mode: true,
      countdown_seconds: 30,
      maintenance_revoke_sessions: true,
    });

    expect(() =>
      updateSystemSettingsSchema.parse({
        maintenance_mode: true,
        countdown_seconds: 301,
      }),
    ).toThrow();

    const verifier = "A".repeat(43);
    expect(
      operatorUnlockSchema.parse({ mode: "password", passwordVerifier: verifier }),
    ).toEqual({
      mode: "password",
      passwordVerifier: verifier,
    });

    expect(
      operatorSandboxUpsertSchema.parse({
        announcement_banner: "Inspect https://gateward.dev/d/123#secretKeyFragment",
        announcement_level: "critical",
        preview_plan_tier: "pro",
        maintenance_countdown_seconds: 45,
      }),
    ).toMatchObject({
      announcement_banner: "Inspect https://gateward.dev/d/123#[fragment-redacted]",
      announcement_level: "critical",
      preview_plan_tier: "pro",
      maintenance_countdown_seconds: 45,
    });

    expect(
      operatorSandboxPublishSchema.parse({
        countdown_seconds: 15,
        maintenance_revoke_sessions: false,
      }),
    ).toEqual({
      countdown_seconds: 15,
      maintenance_revoke_sessions: false,
    });
  });

  it("returns uniform 404 for Bearer API keys and non-operators on unlock and sandbox endpoints", async () => {
    const bearerHeaders = { Authorization: "Bearer gw_live_testtoken12345" };

    expect(
      (
        await unlockStatusGet(
          new Request("http://localhost:3000/api/operator/unlock/status", {
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await unlockPost(
          new Request("http://localhost:3000/api/operator/unlock", {
            method: "POST",
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await sandboxGet(
          new Request("http://localhost:3000/api/operator/sandbox", {
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await sandboxPut(
          new Request("http://localhost:3000/api/operator/sandbox", {
            method: "PUT",
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await sandboxExitPost(
          new Request("http://localhost:3000/api/operator/sandbox/exit", {
            method: "POST",
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    // Non-operator interactive session -> uniform 404 even when OPERATOR_EMAILS is set
    const prevOps = process.env.OPERATOR_EMAILS;
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    try {
      mocks.getCurrentSessionMock.mockResolvedValue(
        makeMemberSession({ email: "member@gateward.dev" }),
      );

      expect(
        (
          await unlockStatusGet(
            new Request("http://localhost:3000/api/operator/unlock/status"),
          )
        ).status,
      ).toBe(404);

      expect(
        (
          await sandboxGet(
            new Request("http://localhost:3000/api/operator/sandbox"),
          )
        ).status,
      ).toBe(404);

      expect(
        (
          await sandboxExitPost(
            new Request("http://localhost:3000/api/operator/sandbox/exit", {
              method: "POST",
            }),
          )
        ).status,
      ).toBe(404);
    } finally {
      if (prevOps === undefined) {
        delete process.env.OPERATOR_EMAILS;
      } else {
        process.env.OPERATOR_EMAILS = prevOps;
      }
    }
  });

  it("requires operator step-up when sandbox publish toggles protected kill-switches or disables maintenance", async () => {
    const prevOps = process.env.OPERATOR_EMAILS;
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    mocks.getCurrentSessionMock.mockResolvedValue({
      ...makeMemberSession({
        email: "ops@gateward.dev",
        operatorUnlockedUntil: new Date(Date.now() + 30 * 60_000).toISOString(),
      }),
      operatorStepUpUntil: null,
    });
    const rlSpy = vi
      .spyOn(rateLimitModule, "enforceUserRateLimit")
      .mockResolvedValue(null);
    const liveSpy = vi.spyOn(settingsModule, "getSystemSettings");
    const sbSpy = vi.spyOn(sandboxModule, "getActiveOperatorSandbox");

    try {
      for (const scenario of [
        {
          live: { ...DEFAULT_SYSTEM_SETTINGS, signupsPaused: false },
          draft: { signups_paused: true },
        },
        {
          live: { ...DEFAULT_SYSTEM_SETTINGS, apiKeysPaused: false },
          draft: { api_keys_paused: true },
        },
        {
          live: { ...DEFAULT_SYSTEM_SETTINGS, maintenanceMode: true },
          draft: { maintenance_mode: false },
        },
      ]) {
        liveSpy.mockResolvedValueOnce(scenario.live);
        sbSpy.mockResolvedValueOnce({
          session_id: "sess-p4-member",
          operator_user_id: "44444444-4444-4444-8444-444444444444",
          draft_settings: scenario.draft,
          preview_plan_tier: null,
          expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });

        const res = await sandboxPublishPost(
          new Request("http://localhost:3000/api/operator/sandbox/publish", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }),
        );
        expect(res.status).toBe(403);
        const body = (await res.json()) as { code?: string };
        expect(body.code).toBe("STEP_UP_REQUIRED");
      }
    } finally {
      rlSpy.mockRestore();
      liveSpy.mockRestore();
      sbSpy.mockRestore();
      if (prevOps === undefined) {
        delete process.env.OPERATOR_EMAILS;
      } else {
        process.env.OPERATOR_EMAILS = prevOps;
      }
    }
  });
});
