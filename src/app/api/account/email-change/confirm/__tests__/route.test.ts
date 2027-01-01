import { beforeEach, describe, expect, it, vi } from "vitest";

const txQueryMock = vi.fn();
const insertGovernanceAuditEventMock = vi.fn().mockResolvedValue(undefined);
const updateStripeCustomerEmailMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { auth: "auth" },
  enforceIpRateLimit: async () => null,
}));

vi.mock("@/lib/security/ip-hash", () => ({
  hashClientIp: () => "hashed-ip-1234",
}));

vi.mock("@/lib/billing/stripe", () => ({
  updateStripeCustomerEmail: (...args: unknown[]) =>
    updateStripeCustomerEmailMock(...args),
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: (...args: unknown[]) =>
    insertGovernanceAuditEventMock(...args),
}));

vi.mock("@/lib/db", () => ({
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

import { POST } from "@/app/api/account/email-change/confirm/route";

const TOKEN_ID = "00000000-0000-4000-8000-000000000200";
const USER_ID = "00000000-0000-4000-8000-000000000201";
const VALID_TOKEN = "a".repeat(32);

describe("POST /api/account/email-change/confirm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 409 for duplicate email BEFORE consuming the token or revoking sessions", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: TOKEN_ID,
            user_id: USER_ID,
            new_email: "taken@example.com",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "00000000-0000-4000-8000-000000000999" }],
      });

    const req = new Request(
      "http://localhost:3000/api/account/email-change/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: VALID_TOKEN }),
      },
    );

    const res = await POST(req);
    const json = (await res.json()) as { error?: string };

    expect(res.status).toBe(409);
    expect(json.error).toContain("already registered");
    expect(txQueryMock).toHaveBeenCalledTimes(2);
    const executedSql = txQueryMock.mock.calls.map((c) => String(c[0])).join("\n");
    expect(executedSql).not.toContain("UPDATE email_change_tokens");
    expect(executedSql).not.toContain("DELETE FROM sessions");
    expect(insertGovernanceAuditEventMock).not.toHaveBeenCalled();
  });

  it("consumes token, updates email, revokes all sessions, and writes governance audit on success", async () => {
    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: TOKEN_ID,
            user_id: USER_ID,
            new_email: "new@example.com",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ billing_customer_id: "cus_123" }],
      }) // UPDATE users
      .mockResolvedValueOnce({ rowCount: 1, rows: [] }) // UPDATE email_change_tokens
      .mockResolvedValueOnce({ rowCount: 2, rows: [] }) // DELETE FROM sessions
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // UPDATE api_keys
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // DELETE password_reset_tokens
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // DELETE mfa_login_challenges
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }); // DELETE recovery_challenges

    const req = new Request(
      "http://localhost:3000/api/account/email-change/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: VALID_TOKEN }),
      },
    );

    const res = await POST(req);
    const json = (await res.json()) as { ok?: boolean; email?: string };

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.email).toBe("new@example.com");

    const deleteSessionCall = txQueryMock.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM sessions"),
    );
    expect(deleteSessionCall).toBeTruthy();
    expect(deleteSessionCall?.[1]).toEqual([USER_ID]);
    expect(insertGovernanceAuditEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: "email.changed",
        scopeType: "user",
        scopeId: USER_ID,
        targetId: TOKEN_ID,
      }),
    );
    expect(updateStripeCustomerEmailMock).toHaveBeenCalledWith(
      "cus_123",
      "new@example.com",
    );
  });
});
