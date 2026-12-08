import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SYSTEM_SETTINGS,
  invalidateSystemSettingsCache,
  type SystemSettings,
} from "@/lib/operator/settings";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getEffectiveSystemSettingsForRequestMock: vi.fn(),
  resolveVerifiedCustomDomainOrgIdMock: vi.fn().mockResolvedValue(null),
  sendEmailMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/operator/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/operator/auth")>();
  return {
    ...actual,
    getEffectiveSystemSettingsForRequest:
      mocks.getEffectiveSystemSettingsForRequestMock,
  };
});

vi.mock("@/lib/orgs/domains", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/orgs/domains")>();
  return {
    ...actual,
    resolveVerifiedCustomDomainOrgId:
      mocks.resolveVerifiedCustomDomainOrgIdMock,
  };
});

vi.mock("@/lib/email/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/mailer")>();
  return {
    ...actual,
    sendEmail: mocks.sendEmailMock,
  };
});

import {
  runReminderSendJob,
  runWebhookDispatchBatch,
} from "@/lib/jobs/handlers";
import { enforceWorkspaceWritesOpen } from "@/lib/operator/auth";
import * as settingsMod from "@/lib/operator/settings";
import { proxy } from "@/proxy";

function makeSettings(overrides?: Partial<SystemSettings>): SystemSettings {
  return {
    ...DEFAULT_SYSTEM_SETTINGS,
    ...overrides,
  };
}

describe("Site Controls & Maintenance Phase 4 integration", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateSystemSettingsCache();
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = "https://gateward.dev";
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    mocks.queryMock.mockResolvedValue({ rows: [] });
    mocks.resolveVerifiedCustomDomainOrgIdMock.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateSystemSettingsCache();
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    if (prevAppUrl === undefined) {
      delete process.env.NEXT_PUBLIC_APP_URL;
    } else {
      process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
    }
  });

  it("proxy enforces read_only maintenance: allows reads and recipient reveals, blocks API writes with MAINTENANCE_READ_ONLY", async () => {
    const readOnlyLive = makeSettings({
      maintenanceMode: true,
      maintenanceScope: "read_only",
      maintenanceStartsAt: new Date(Date.now() - 60_000).toISOString(),
      maintenanceEndsAt: "2026-12-08T04:00:00.000Z",
      maintenanceMessage: "Read-only storage compaction",
    });

    mocks.getEffectiveSystemSettingsForRequestMock.mockResolvedValue({
      live: readOnlyLive,
      effective: readOnlyLive,
      operator: {
        isVerifiedOperator: false,
        sessionId: null,
        userId: null,
        sandbox: null,
      },
    });

    const getHomeRes = await proxy(
      new NextRequest("https://gateward.dev/", { headers: { host: "gateward.dev" } }),
    );
    expect(getHomeRes.status).toBe(200);

    const revealRes = await proxy(
      new NextRequest("https://gateward.dev/api/transfers/abc/reveal", {
        method: "POST",
        headers: { host: "gateward.dev", origin: "https://gateward.dev" },
      }),
    );
    expect(revealRes.status).toBe(200);

    const initWriteRes = await proxy(
      new NextRequest("https://gateward.dev/api/transfers/init", {
        method: "POST",
        headers: { host: "gateward.dev", origin: "https://gateward.dev" },
      }),
    );
    expect(initWriteRes.status).toBe(503);
    expect(initWriteRes.headers.get("retry-after")).toBe("300");
    expect(await initWriteRes.json()).toMatchObject({
      code: "MAINTENANCE_READ_ONLY",
      maintenance_scope: "read_only",
      maintenance_ends_at: "2026-12-08T04:00:00.000Z",
    });
  });

  it("proxy enforces workspace_only maintenance: keeps public & recipient links open while blocking /app with ETA HTML", async () => {
    const wsOnlyLive = makeSettings({
      maintenanceMode: true,
      maintenanceScope: "workspace_only",
      maintenanceStartsAt: new Date(Date.now() - 60_000).toISOString(),
      maintenanceEndsAt: "2026-12-08T05:30:00.000Z",
      maintenanceMessage: "Workspace database migration",
    });

    mocks.getEffectiveSystemSettingsForRequestMock.mockResolvedValue({
      live: wsOnlyLive,
      effective: wsOnlyLive,
      operator: {
        isVerifiedOperator: false,
        sessionId: null,
        userId: null,
        sandbox: null,
      },
    });

    expect(
      (
        await proxy(
          new NextRequest("https://gateward.dev/d/link-123", {
            headers: { host: "gateward.dev" },
          }),
        )
      ).status,
    ).toBe(200);

    const appPageRes = await proxy(
      new NextRequest("https://gateward.dev/app/send", {
        headers: { host: "gateward.dev" },
      }),
    );
    expect(appPageRes.status).toBe(503);
    const html = await appPageRes.text();
    expect(html).toContain("Workspace is temporarily paused for maintenance");
    expect(html).toContain("2026-12-08 05:30 UTC");
    expect(html).toContain('href="/status"');
    expect(html).not.toContain("style=");

    const appApiRes = await proxy(
      new NextRequest("https://gateward.dev/api/transfers/init", {
        method: "POST",
        headers: { host: "gateward.dev", origin: "https://gateward.dev" },
      }),
    );
    expect(appApiRes.status).toBe(503);
    expect(await appApiRes.json()).toMatchObject({
      code: "MAINTENANCE_MODE",
      maintenance_scope: "workspace_only",
    });
  });

  it("proxy honors maintenanceAutoEnd and isolates operator immunity vs sandbox preview", async () => {
    const autoExpiredLive = makeSettings({
      maintenanceMode: true,
      maintenanceScope: "full",
      maintenanceStartsAt: new Date(Date.now() - 120_000).toISOString(),
      maintenanceEndsAt: new Date(Date.now() - 5_000).toISOString(),
      maintenanceAutoEnd: true,
    });
    mocks.getEffectiveSystemSettingsForRequestMock.mockResolvedValueOnce({
      live: autoExpiredLive,
      effective: autoExpiredLive,
      operator: {
        isVerifiedOperator: false,
        sessionId: null,
        userId: null,
        sandbox: null,
      },
    });
    expect(
      (
        await proxy(
          new NextRequest("https://gateward.dev/", {
            headers: { host: "gateward.dev" },
          }),
        )
      ).status,
    ).toBe(200);

    // Operator without sandbox bypasses full maintenance; operator with sandbox sees sandbox 503 HTML
    const activeFull = makeSettings({
      maintenanceMode: true,
      maintenanceScope: "full",
      maintenanceStartsAt: null,
    });
    mocks.getEffectiveSystemSettingsForRequestMock.mockResolvedValueOnce({
      live: activeFull,
      effective: activeFull,
      operator: {
        isVerifiedOperator: true,
        sessionId: "sess-op",
        userId: "11111111-1111-4111-8111-111111111111",
        sandbox: null,
      },
    });
    expect(
      (
        await proxy(
          new NextRequest("https://gateward.dev/", {
            headers: { host: "gateward.dev" },
          }),
        )
      ).status,
    ).toBe(200);

    const sandboxEffective = makeSettings({
      maintenanceMode: true,
      maintenanceScope: "full",
      maintenanceStartsAt: null,
    });
    mocks.getEffectiveSystemSettingsForRequestMock.mockResolvedValueOnce({
      live: DEFAULT_SYSTEM_SETTINGS,
      effective: sandboxEffective,
      operator: {
        isVerifiedOperator: true,
        sessionId: "sess-op",
        userId: "11111111-1111-4111-8111-111111111111",
        sandbox: {
          draftSettings: { maintenance_mode: true },
          previewPlanTier: null,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        },
      },
    });
    const sandboxRes = await proxy(
      new NextRequest("https://gateward.dev/", {
        headers: { host: "gateward.dev" },
      }),
    );
    expect(sandboxRes.status).toBe(503);
    expect(await sandboxRes.text()).toContain("SANDBOX PREVIEW — Only visible to you");
  });

  it("enforceWorkspaceWritesOpen blocks normal users and sandbox operators while exempting live operators", async () => {
    vi.spyOn(settingsMod, "getSystemSettings").mockResolvedValue(
      makeSettings({ workspaceWritesPaused: true }),
    );
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";

    // Anonymous / regular request without valid operator cookie -> 503
    const userRes = await enforceWorkspaceWritesOpen(
      new Request("https://gateward.dev/api/transfers/init", { method: "POST" }),
    );
    expect(userRes).not.toBeNull();
    expect(userRes!.status).toBe(503);
    expect(userRes!.headers.get("retry-after")).toBe("300");
    expect((await userRes!.json()).code).toBe("WORKSPACE_WRITES_PAUSED");

    // Verified operator without sandbox -> null (exempt)
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          session_id: "sess-op",
          user_id: "11111111-1111-4111-8111-111111111111",
          email: "ops@gateward.dev",
          email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
          suspended_at: null,
          draft_settings_json: null,
          preview_plan_tier: null,
          sandbox_expires_at: null,
        },
      ],
    });
    const opRes = await enforceWorkspaceWritesOpen(
      new Request("https://gateward.dev/api/transfers/init", {
        method: "POST",
        headers: { Cookie: "gw_session=valid_op_session_token_12345" },
      }),
    );
    expect(opRes).toBeNull();

    // Verified operator with active sandbox draft overriding workspace_writes_paused -> 503
    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        {
          session_id: "sess-op",
          user_id: "11111111-1111-4111-8111-111111111111",
          email: "ops@gateward.dev",
          email_verified_at: new Date("2026-12-01T00:00:00.000Z"),
          suspended_at: null,
          draft_settings_json: { workspace_writes_paused: true },
          preview_plan_tier: null,
          sandbox_expires_at: new Date(Date.now() + 3600_000),
        },
      ],
    });
    const sandboxOpRes = await enforceWorkspaceWritesOpen(
      new Request("https://gateward.dev/api/transfers/init", {
        method: "POST",
        headers: { Cookie: "gw_session=valid_op_session_token_12345" },
      }),
    );
    expect(sandboxOpRes).not.toBeNull();
    expect(sandboxOpRes!.status).toBe(503);
    expect((await sandboxOpRes!.json()).code).toBe("WORKSPACE_WRITES_PAUSED");
  });

  it("defers webhook dispatch batches and reminder jobs when nonCriticalEmailsPaused is enabled", async () => {
    vi.spyOn(settingsMod, "getSystemSettings").mockResolvedValue(
      makeSettings({ nonCriticalEmailsPaused: true }),
    );

    const dispatchRes = await runWebhookDispatchBatch();
    expect(dispatchRes).toEqual({
      ok: true,
      claimed: 0,
      delivered: 0,
      failed: 0,
      dead_letter: 0,
    });
    expect(mocks.withTransactionMock).not.toHaveBeenCalled();

    await runReminderSendJob({
      target_kind: "transfer",
      target_id: "11111111-1111-4111-8111-111111111111",
      schedule_id: "22222222-2222-4222-8222-222222222222",
    });
    expect(mocks.queryMock).not.toHaveBeenCalled();
    expect(mocks.sendEmailMock).not.toHaveBeenCalled();
  });
});
