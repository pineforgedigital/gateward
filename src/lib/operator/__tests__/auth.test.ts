import { describe, expect, it } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  isOperatorConsoleUnlocked,
  isOperatorEmail,
  isVerifiedOperatorSession,
  OPERATOR_UNLOCK_SLIDING_REFRESH_MINUTES,
  OPERATOR_UNLOCK_TTL_MINUTES,
  parseOperatorEmailAllowlist,
  requireOperatorApiSession,
  sanitizeOperatorNextPath,
} from "@/lib/operator/auth";

function makeSession(overrides?: {
  email?: string;
  emailVerifiedAt?: string | null;
  operatorUnlockedUntil?: string | null;
}): AuthenticatedSession {
  const defaultUnlockedUntil = new Date(Date.now() + 20 * 60_000).toISOString();
  return {
    sessionId: "sess-1",
    operatorUnlockedUntil:
      overrides?.operatorUnlockedUntil === undefined
        ? defaultUnlockedUntil
        : overrides.operatorUnlockedUntil,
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

    // Verified allowlisted interactive session with active unlock -> ok
    const okRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview"),
      env,
      async () => makeSession(),
    );
    expect(okRes.ok).toBe(true);
  });

  it("requires operator_unlocked_until by default (403 OPERATOR_UNLOCK_REQUIRED) and respects requireUnlock=false", async () => {
    const env = { OPERATOR_EMAILS: "ops@gateward.dev" };
    expect(OPERATOR_UNLOCK_TTL_MINUTES).toBe(60);
    expect(OPERATOR_UNLOCK_SLIDING_REFRESH_MINUTES).toBe(55);

    expect(isOperatorConsoleUnlocked(makeSession({ operatorUnlockedUntil: null }))).toBe(
      false,
    );
    expect(
      isOperatorConsoleUnlocked(
        makeSession({
          operatorUnlockedUntil: new Date(Date.now() - 60_000).toISOString(),
        }),
      ),
    ).toBe(false);
    expect(isOperatorConsoleUnlocked(makeSession())).toBe(true);

    // Null unlock -> 403 OPERATOR_UNLOCK_REQUIRED
    const nullUnlockRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview"),
      env,
      async () => makeSession({ operatorUnlockedUntil: null }),
    );
    expect(nullUnlockRes.ok).toBe(false);
    if (!nullUnlockRes.ok) {
      expect(nullUnlockRes.response.status).toBe(403);
      const body = (await nullUnlockRes.response.json()) as { code?: string };
      expect(body.code).toBe("OPERATOR_UNLOCK_REQUIRED");
    }

    // Expired unlock -> 403 OPERATOR_UNLOCK_REQUIRED
    const expiredUnlockRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/overview"),
      env,
      async () =>
        makeSession({
          operatorUnlockedUntil: new Date(Date.now() - 5_000).toISOString(),
        }),
    );
    expect(expiredUnlockRes.ok).toBe(false);
    if (!expiredUnlockRes.ok) {
      expect(expiredUnlockRes.response.status).toBe(403);
      const body = (await expiredUnlockRes.response.json()) as { code?: string };
      expect(body.code).toBe("OPERATOR_UNLOCK_REQUIRED");
    }

    // requireUnlock: false permits verified operator even when console is locked
    const bypassUnlockRes = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/unlock/status"),
      env,
      async () => makeSession({ operatorUnlockedUntil: null }),
      { requireUnlock: false },
    );
    expect(bypassUnlockRes.ok).toBe(true);
  });

  it("strictly sanitizes operator post-unlock next redirect targets", () => {
    expect(sanitizeOperatorNextPath("/operator")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator/users?q=abc")).toBe(
      "/operator/users?q=abc",
    );
    expect(sanitizeOperatorNextPath("//evil.com/operator")).toBe("/operator");
    expect(sanitizeOperatorNextPath("https://evil.com")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/app")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator/unlock")).toBe("/operator");
    expect(sanitizeOperatorNextPath("/operator/unlock?next=/operator/users")).toBe(
      "/operator",
    );
    expect(sanitizeOperatorNextPath("/operator\\evil")).toBe("/operator");
    expect(sanitizeOperatorNextPath(null)).toBe("/operator");
  });
});
