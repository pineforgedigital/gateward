import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  DEFAULT_SYSTEM_SETTINGS,
  invalidateSystemSettingsCache,
  isRequestBlockedByMaintenance,
} from "@/lib/operator/settings";
import { STRICT_POW_DIFFICULTY_BONUS } from "@/lib/security/pow";
import { derivePublicStatusSnapshot } from "@/lib/status/public-status";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  getCurrentSessionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
  enforceUserRateLimitMock: vi.fn().mockResolvedValue(null),
  enforceIpRateLimitMock: vi.fn().mockResolvedValue(null),
  checkActiveSentinelContainmentMock: vi.fn().mockResolvedValue(null),
  resolveOperatorRequestContextMock: vi.fn(),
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
    enforceIpRateLimit: mocks.enforceIpRateLimitMock,
  };
});

vi.mock("@/lib/sentinel/runtime", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/sentinel/runtime")>();
  return {
    ...actual,
    checkActiveSentinelContainment: mocks.checkActiveSentinelContainmentMock,
  };
});

vi.mock("@/lib/operator/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/operator/auth")>();
  return {
    ...actual,
    resolveOperatorRequestContext: mocks.resolveOperatorRequestContextMock,
  };
});

import { POST as revokeAllSessionsPost } from "@/app/api/operator/sessions/revoke-all/route";
import { GET as powChallengeGet } from "@/app/api/security/pow-challenge/route";
import { resolveAuthContext } from "@/lib/auth/context";
import * as settingsMod from "@/lib/operator/settings";

const OP_ID = "11111111-1111-4111-8111-111111111111";

function makeOperatorSession(options?: {
  stepUp?: boolean;
}): AuthenticatedSession {
  const future = new Date(Date.now() + 15 * 60_000).toISOString();
  return {
    sessionId: "sess-site-controls-p2",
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

describe("Site Controls & Maintenance Phase 2 enforcement", () => {
  const prevPowBits = process.env.POW_DIFFICULTY_BITS;

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateSystemSettingsCache();
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    process.env.POW_DIFFICULTY_BITS = "10";
    mocks.queryMock.mockResolvedValue({ rows: [] });
    mocks.enforceUserRateLimitMock.mockResolvedValue(null);
    mocks.enforceIpRateLimitMock.mockResolvedValue(null);
    mocks.checkActiveSentinelContainmentMock.mockResolvedValue(null);
    mocks.resolveOperatorRequestContextMock.mockResolvedValue({
      isVerifiedOperator: false,
      sessionId: null,
      userId: null,
      sandbox: null,
    });
    mocks.getCurrentSessionMock.mockResolvedValue(
      makeOperatorSession({ stepUp: false }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateSystemSettingsCache();
    if (prevPowBits === undefined) {
      delete process.env.POW_DIFFICULTY_BITS;
    } else {
      process.env.POW_DIFFICULTY_BITS = prevPowBits;
    }
  });

  it("enforces full, read_only, and workspace_only maintenance scopes accurately", () => {
    // Exempt paths never blocked under any scope
    expect(isRequestBlockedByMaintenance("/status", "GET", "full")).toBe(false);
    expect(isRequestBlockedByMaintenance("/operator/controls", "GET", "full")).toBe(false);
    expect(isRequestBlockedByMaintenance("/api/auth/login", "POST", "full")).toBe(false);
    // Signup endpoints are NOT exempt
    expect(
      isRequestBlockedByMaintenance("/api/auth/signup/otp/request", "POST", "full"),
    ).toBe(true);

    // full blocks non-exempt GET & POST
    expect(isRequestBlockedByMaintenance("/d/123", "GET", "full")).toBe(true);
    expect(isRequestBlockedByMaintenance("/app/send", "GET", "full")).toBe(true);

    // read_only allows GET and recipient decrypt/handoff POSTs, blocks workspace writes
    expect(isRequestBlockedByMaintenance("/app", "GET", "read_only")).toBe(false);
    expect(isRequestBlockedByMaintenance("/d/123", "GET", "read_only")).toBe(false);
    expect(
      isRequestBlockedByMaintenance("/api/transfers/abc/reveal", "POST", "read_only"),
    ).toBe(false);
    expect(
      isRequestBlockedByMaintenance("/api/transfers/abc/confirm-burn", "POST", "read_only"),
    ).toBe(false);
    expect(
      isRequestBlockedByMaintenance("/api/rooms/room1/access", "POST", "read_only"),
    ).toBe(false);
    expect(
      isRequestBlockedByMaintenance("/api/transfers/init", "POST", "read_only"),
    ).toBe(true);
    expect(
      isRequestBlockedByMaintenance("/api/dropboxes/box1/init", "POST", "read_only"),
    ).toBe(true);

    // workspace_only blocks /app/* and workspace APIs while allowing public & guest exchange
    expect(isRequestBlockedByMaintenance("/app", "GET", "workspace_only")).toBe(true);
    expect(isRequestBlockedByMaintenance("/app/send", "GET", "workspace_only")).toBe(true);
    expect(
      isRequestBlockedByMaintenance("/api/transfers/init", "POST", "workspace_only"),
    ).toBe(true);
    expect(isRequestBlockedByMaintenance("/", "GET", "workspace_only")).toBe(false);
    expect(isRequestBlockedByMaintenance("/d/123", "GET", "workspace_only")).toBe(false);
    expect(
      isRequestBlockedByMaintenance("/api/transfers/abc/reveal", "POST", "workspace_only"),
    ).toBe(false);
    expect(
      isRequestBlockedByMaintenance("/api/dropboxes/box1/init", "POST", "workspace_only"),
    ).toBe(false);
  });

  it("blocks gw_live_* Bearer API keys with 503 API_KEYS_PAUSED when apiKeysPaused is true", async () => {
    vi.spyOn(settingsMod, "getSystemSettings").mockResolvedValue({
      ...DEFAULT_SYSTEM_SETTINGS,
      apiKeysPaused: true,
    });

    const apiKeyRes = await resolveAuthContext(
      new Request("http://localhost:3000/api/transfers", {
        headers: { Authorization: "Bearer gw_live_0123456789abcdef0123456789abcdef" },
      }),
      "transfers:read",
    );
    expect(apiKeyRes.ok).toBe(false);
    if (!apiKeyRes.ok) {
      expect(apiKeyRes.response.status).toBe(503);
      expect(apiKeyRes.response.headers.get("retry-after")).toBe("300");
      expect((await apiKeyRes.response.json()).code).toBe("API_KEYS_PAUSED");
    }

    // Browser cookie session still resolves normally
    const sessionRes = await resolveAuthContext(
      new Request("http://localhost:3000/api/transfers"),
      "transfers:read",
    );
    expect(sessionRes.ok).toBe(true);
  });

  it("raises PoW challenge difficulty in strict mode for non-operators", async () => {
    vi.spyOn(settingsMod, "getSystemSettings").mockResolvedValue({
      ...DEFAULT_SYSTEM_SETTINGS,
      powStrictMode: true,
    });

    const userChal = await powChallengeGet(
      new Request("http://localhost:3000/api/security/pow-challenge?purpose=abuse_report"),
    );
    expect(userChal.status).toBe(200);
    const userJson = (await userChal.json()) as { difficulty_bits: number };
    expect(userJson.difficulty_bits).toBe(10 + STRICT_POW_DIFFICULTY_BONUS);

    // Verified operator (not in sandbox) stays at base difficulty
    mocks.resolveOperatorRequestContextMock.mockResolvedValueOnce({
      isVerifiedOperator: true,
      sessionId: "sess-op",
      userId: OP_ID,
      sandbox: null,
    });
    const opChal = await powChallengeGet(
      new Request("http://localhost:3000/api/security/pow-challenge?purpose=abuse_report"),
    );
    expect(opChal.status).toBe(200);
    const opJson = (await opChal.json()) as { difficulty_bits: number };
    expect(opJson.difficulty_bits).toBe(10);
  });

  it("gates POST /api/operator/sessions/revoke-all behind stealth 404 and operator step-up", async () => {
    // Non-operator -> 404
    mocks.getCurrentSessionMock.mockResolvedValueOnce({
      ...makeOperatorSession({ stepUp: true }),
      user: {
        ...makeOperatorSession().user,
        email: "regular@example.com",
      },
    });
    const nonOpRes = await revokeAllSessionsPost(
      new Request("http://localhost:3000/api/operator/sessions/revoke-all", {
        method: "POST",
        body: JSON.stringify({ reason: "Incident response" }),
      }),
    );
    expect(nonOpRes.status).toBe(404);

    // Operator without step-up -> 403 STEP_UP_REQUIRED
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeOperatorSession({ stepUp: false }),
    );
    const noStepUpRes = await revokeAllSessionsPost(
      new Request("http://localhost:3000/api/operator/sessions/revoke-all", {
        method: "POST",
        body: JSON.stringify({ reason: "Incident response" }),
      }),
    );
    expect(noStepUpRes.status).toBe(403);
    expect((await noStepUpRes.json()).code).toBe("STEP_UP_REQUIRED");

    // Operator with step-up -> 200 with revoked_count
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeOperatorSession({ stepUp: true }),
    );
    mocks.withTransactionMock.mockImplementationOnce(
      async (
        fn: (c: {
          query: (s: string, p: unknown[]) => Promise<unknown>;
        }) => Promise<unknown>,
      ) =>
        fn({
          query: async () => ({ rowCount: 17, rows: [] }),
        }),
    );
    const okRes = await revokeAllSessionsPost(
      new Request("http://localhost:3000/api/operator/sessions/revoke-all", {
        method: "POST",
        body: JSON.stringify({ reason: "Emergency credential rotation" }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ ok: true, revoked_count: 17 });
  });

  it("derives scheduled window ETA, read_only scope, CTA banner, and paused controls in public status", () => {
    const scheduledSnap = derivePublicStatusSnapshot({
      dbHealthy: true,
      storageHealthy: true,
      backgroundDeliveryHealthy: true,
      emailConfigured: true,
      maintenanceState: "scheduled",
      maintenanceScope: "read_only",
      maintenanceStartsAt: "2026-12-08T02:00:00.000Z",
      maintenanceEndsAt: "2026-12-08T03:00:00.000Z",
      maintenanceMessage: "Storage index compaction",
      announcementBanner: "Planned read-only window tonight",
      announcementLevel: "info",
      announcementCtaLabel: "Changelog",
      announcementCtaHref: "/changelog",
      signupsPaused: true,
      guestUploadsPaused: false,
      workspaceWritesPaused: true,
    });

    expect(scheduledSnap.overallState).toBe("operational");
    expect(scheduledSnap.maintenance).toEqual({
      state: "scheduled",
      scope: "read_only",
      startsAt: "2026-12-08T02:00:00.000Z",
      endsAt: "2026-12-08T03:00:00.000Z",
      message: "Storage index compaction",
    });
    expect(scheduledSnap.announcement).toEqual({
      message: "Planned read-only window tonight",
      level: "info",
      ctaLabel: "Changelog",
      ctaHref: "/changelog",
    });
    expect(scheduledSnap.pausedControls).toEqual({
      signupsPaused: true,
      guestUploadsPaused: false,
      workspaceWritesPaused: true,
    });

    const activeReadOnly = derivePublicStatusSnapshot({
      dbHealthy: true,
      storageHealthy: true,
      backgroundDeliveryHealthy: true,
      emailConfigured: true,
      maintenanceState: "active",
      maintenanceScope: "read_only",
      maintenanceStartsAt: "2026-12-08T02:00:00.000Z",
      maintenanceEndsAt: "2026-12-08T03:00:00.000Z",
      maintenanceMessage: "Read-only compaction active",
      announcementBanner: null,
      announcementLevel: "info",
    });
    expect(activeReadOnly.overallState).toBe("maintenance");
    expect(activeReadOnly.overallLabel).toBe("Read-only maintenance in progress");
  });
});
