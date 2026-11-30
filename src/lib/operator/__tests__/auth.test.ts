import { describe, expect, it } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  isOperatorEmail,
  isVerifiedOperatorSession,
  parseOperatorEmailAllowlist,
  requireOperatorApiSession,
} from "@/lib/operator/auth";

function makeSession(overrides?: {
  email?: string;
  emailVerifiedAt?: string | null;
}): AuthenticatedSession {
  return {
    sessionId: "sess-1",
    user: {
      id: "user-1",
      email: overrides?.email ?? "ops@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: "team",
      emailVerifiedAt:
        overrides?.emailVerifiedAt === undefined
          ? "2026-11-30T10:00:00.000Z"
          : overrides.emailVerifiedAt,
      createdAt: "2026-11-30T09:00:00.000Z",
    },
  };
}

describe("Strict operator allowlist & session guards (P2-8)", () => {
  it("disables operator access by default when OPERATOR_EMAILS is unset or empty", () => {
    expect(parseOperatorEmailAllowlist(undefined).size).toBe(0);
    expect(parseOperatorEmailAllowlist("").size).toBe(0);
    expect(parseOperatorEmailAllowlist("   ,  ").size).toBe(0);
    expect(isOperatorEmail("ops@gateward.dev", {})).toBe(false);
    expect(isOperatorEmail("ops@gateward.dev", { OPERATOR_EMAILS: "" })).toBe(
      false,
    );
  });

  it("matches comma-separated OPERATOR_EMAILS case-insensitively", () => {
    const env = {
      OPERATOR_EMAILS: " Ops@Gateward.dev , safety@pineforge.digital ",
    };
    expect(isOperatorEmail("ops@gateward.dev", env)).toBe(true);
    expect(isOperatorEmail("SAFETY@PINEFORGE.DIGITAL", env)).toBe(true);
    expect(isOperatorEmail("user@example.com", env)).toBe(false);
  });

  it("requires both verified email and allowlist membership on interactive sessions", () => {
    const env = { OPERATOR_EMAILS: "ops@gateward.dev" };
    expect(isVerifiedOperatorSession(null, env)).toBe(false);
    expect(
      isVerifiedOperatorSession(makeSession({ emailVerifiedAt: null }), env),
    ).toBe(false);
    expect(
      isVerifiedOperatorSession(makeSession({ email: "other@gateward.dev" }), env),
    ).toBe(false);
    expect(isVerifiedOperatorSession(makeSession(), env)).toBe(true);
  });

  it("returns uniform 404 for Bearer API keys, unverified accounts, and non-operators", async () => {
    const env = { OPERATOR_EMAILS: "ops@gateward.dev" };

    // Even with a valid verified session callback, any Authorization Bearer header is rejected with 404
    const bearerRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview", {
        headers: { Authorization: "Bearer gw_live_abc123" },
      }),
      env,
      async () => makeSession(),
    );
    expect(bearerRes.ok).toBe(false);
    if (!bearerRes.ok) {
      expect(bearerRes.response.status).toBe(404);
    }

    // Unverified email session -> 404
    const unverifiedRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview"),
      env,
      async () => makeSession({ emailVerifiedAt: null }),
    );
    expect(unverifiedRes.ok).toBe(false);
    if (!unverifiedRes.ok) {
      expect(unverifiedRes.response.status).toBe(404);
    }

    // Non-operator session -> 404
    const regularUserRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview"),
      env,
      async () => makeSession({ email: "regular@example.com" }),
    );
    expect(regularUserRes.ok).toBe(false);
    if (!regularUserRes.ok) {
      expect(regularUserRes.response.status).toBe(404);
    }

    // Verified allowlisted interactive session -> ok
    const okRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview"),
      env,
      async () => makeSession(),
    );
    expect(okRes.ok).toBe(true);
  });
});
