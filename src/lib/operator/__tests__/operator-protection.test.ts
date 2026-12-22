import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
const txQueryMock = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  withTransaction: async (fn: (client: { query: typeof txQueryMock }) => Promise<unknown>) =>
    fn({ query: txQueryMock }),
}));

import {
  deleteOperatorUser,
  OperatorActionError,
  resetOperatorUserTotpMfa,
  revokeOperatorUserSessions,
  suspendOperatorUser,
} from "@/lib/operator/service";

describe("Sentinel operator account protection", () => {
  const originalOperatorEmails = process.env.OPERATOR_EMAILS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPERATOR_EMAILS = "admin@gateward.dev,secops@gateward.dev";
  });

  afterEach(() => {
    if (originalOperatorEmails === undefined) {
      delete process.env.OPERATOR_EMAILS;
    } else {
      process.env.OPERATOR_EMAILS = originalOperatorEmails;
    }
  });

  it("blocks suspendOperatorUser on any account in OPERATOR_EMAILS", async () => {
    txQueryMock.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000020",
          email: "SecOps@Gateward.dev",
        },
      ],
    });

    await expect(
      suspendOperatorUser({
        targetUserId: "00000000-0000-4000-8000-000000000020",
        reason: "Test",
        operatorUserId: "00000000-0000-4000-8000-000000000010",
        ipHash: "abc123",
      }),
    ).rejects.toMatchObject({
      status: 403,
    } satisfies Partial<OperatorActionError>);
  });

  it("blocks resetOperatorUserTotpMfa on any account in OPERATOR_EMAILS", async () => {
    txQueryMock.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000020",
          email: "admin@gateward.dev",
          email_verified_at: new Date(),
        },
      ],
    });

    await expect(
      resetOperatorUserTotpMfa({
        targetUserId: "00000000-0000-4000-8000-000000000020",
        reason: "Test",
        operatorUserId: "00000000-0000-4000-8000-000000000010",
        ipHash: "abc123",
      }),
    ).rejects.toMatchObject({
      status: 403,
    } satisfies Partial<OperatorActionError>);
  });

  it("blocks deleteOperatorUser on any account in OPERATOR_EMAILS", async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000020",
          email: "admin@gateward.dev",
          billing_subscription_id: null,
        },
      ],
    });

    await expect(
      deleteOperatorUser({
        targetUserId: "00000000-0000-4000-8000-000000000020",
        confirmEmail: "admin@gateward.dev",
        reason: "Test",
        operatorUserId: "00000000-0000-4000-8000-000000000010",
        ipHash: "abc123",
      }),
    ).rejects.toMatchObject({
      status: 403,
    } satisfies Partial<OperatorActionError>);
  });

  it("blocks revokeOperatorUserSessions on another account in OPERATOR_EMAILS", async () => {
    txQueryMock.mockResolvedValueOnce({
      rows: [
        {
          id: "00000000-0000-4000-8000-000000000020",
          email: "SecOps@Gateward.dev",
        },
      ],
    });

    await expect(
      revokeOperatorUserSessions({
        targetUserId: "00000000-0000-4000-8000-000000000020",
        currentSessionId: "sess-1",
        operatorUserId: "00000000-0000-4000-8000-000000000010",
        ipHash: "abc123",
      }),
    ).rejects.toMatchObject({
      status: 403,
    } satisfies Partial<OperatorActionError>);
  });
});
