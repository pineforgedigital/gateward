import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireOperatorApiSessionMock = vi.fn();
const requireOperatorStepUpMock = vi.fn();
const resetOperatorUserTotpMfaMock = vi.fn();
const sendEmailMock = vi.fn().mockResolvedValue({ sent: true });

vi.mock("@/lib/operator/auth", () => ({
  requireOperatorApiSession: (...args: unknown[]) =>
    requireOperatorApiSessionMock(...args),
}));

vi.mock("@/lib/operator/step-up", () => ({
  requireOperatorStepUp: (...args: unknown[]) =>
    requireOperatorStepUpMock(...args),
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { operatorAction: "operatorAction" },
  enforceUserRateLimit: async () => null,
}));

vi.mock("@/lib/operator/service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/operator/service")>();
  return {
    ...actual,
    resetOperatorUserTotpMfa: (...args: unknown[]) =>
      resetOperatorUserTotpMfaMock(...args),
  };
});

vi.mock("@/lib/email/delivery", () => ({
  sendEmailWithRetryFallback: (...args: unknown[]) => sendEmailMock(...args),
}));

import { POST } from "@/app/api/operator/users/[id]/reset-mfa/route";

const TARGET_USER_ID = "00000000-0000-4000-8000-000000000099";

describe("POST /api/operator/users/[id]/reset-mfa", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.IP_HASH_PEPPER = "test-pepper-000000000000000000000000";
  });

  it("conceals operator route with 404 when caller is not a verified operator", async () => {
    requireOperatorApiSessionMock.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "Not found" }, { status: 404 }),
    });

    const req = new Request(
      `https://gateward.dev/api/operator/users/${TARGET_USER_ID}/reset-mfa`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Lost authenticator device" }),
      },
    );
    const res = await POST(req, {
      params: Promise.resolve({ id: TARGET_USER_ID }),
    });
    expect(res.status).toBe(404);
  });

  it("requires operator step-up verification (403) before resetting MFA", async () => {
    requireOperatorApiSessionMock.mockResolvedValue({
      ok: true,
      session: {
        user: { id: "op-1", email: "contact@gateward.dev" },
      },
    });
    requireOperatorStepUpMock.mockReturnValue({
      ok: false,
      response: NextResponse.json(
        { error: "Operator step-up verification required." },
        { status: 403 },
      ),
    });

    const req = new Request(
      `https://gateward.dev/api/operator/users/${TARGET_USER_ID}/reset-mfa`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Lost authenticator device" }),
      },
    );
    const res = await POST(req, {
      params: Promise.resolve({ id: TARGET_USER_ID }),
    });
    expect(res.status).toBe(403);
    expect(resetOperatorUserTotpMfaMock).not.toHaveBeenCalled();
  });

  it("resets user TOTP MFA, revokes active sessions/keys, and notifies user email", async () => {
    requireOperatorApiSessionMock.mockResolvedValue({
      ok: true,
      session: {
        user: { id: "op-1", email: "contact@gateward.dev" },
      },
    });
    requireOperatorStepUpMock.mockReturnValue({ ok: true });
    resetOperatorUserTotpMfaMock.mockResolvedValue({
      id: TARGET_USER_ID,
      verifiedEmail: "lockedout@gateward.dev",
      revokedSessions: 2,
      revokedApiKeys: 1,
    });

    const req = new Request(
      `https://gateward.dev/api/operator/users/${TARGET_USER_ID}/reset-mfa`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Verified ownership after lost TOTP phone",
        }),
      },
    );
    const res = await POST(req, {
      params: Promise.resolve({ id: TARGET_USER_ID }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      revoked_sessions?: number;
      revoked_api_keys?: number;
      email_notified?: boolean;
    };

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.revoked_sessions).toBe(2);
    expect(json.revoked_api_keys).toBe(1);
    expect(json.email_notified).toBe(true);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });
});
