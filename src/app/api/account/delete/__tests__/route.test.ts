import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentSessionMock = vi.fn();
const queryMock = vi.fn();
const withTransactionMock = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: (...args: unknown[]) => getCurrentSessionMock(...args),
  clearSessionCookie: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  withTransaction: (...args: unknown[]) => withTransactionMock(...args),
}));

import { POST } from "@/app/api/account/delete/route";

describe("POST /api/account/delete operator protection", () => {
  const originalOperatorEmails = process.env.OPERATOR_EMAILS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPERATOR_EMAILS = "admin@gateward.dev";
  });

  afterEach(() => {
    if (originalOperatorEmails === undefined) {
      delete process.env.OPERATOR_EMAILS;
    } else {
      process.env.OPERATOR_EMAILS = originalOperatorEmails;
    }
  });

  it("blocks self-deletion for accounts listed in OPERATOR_EMAILS without touching DB", async () => {
    getCurrentSessionMock.mockResolvedValue({
      sessionId: "00000000-0000-4000-8000-000000000001",
      operatorUnlockedUntil: null,
      user: {
        id: "00000000-0000-4000-8000-000000000010",
        email: "Admin@Gateward.dev",
        firstName: "Admin",
        lastName: "User",
        createdAt: "2026-01-01T00:00:00.000Z",
        publicKeyBase64Url: "AAAA",
        emailVerifiedAt: "2026-01-01T00:00:00.000Z",
        planTier: "team",
      },
    });

    const req = new Request("http://localhost:3000/api/account/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm_email: "admin@gateward.dev" }),
    });

    const res = await POST(req);
    const body = (await res.json()) as { error?: string; code?: string };

    expect(res.status).toBe(403);
    expect(body.code).toBe("OPERATOR_ACCOUNT_PROTECTED");
    expect(queryMock).not.toHaveBeenCalled();
    expect(withTransactionMock).not.toHaveBeenCalled();
  });
});
