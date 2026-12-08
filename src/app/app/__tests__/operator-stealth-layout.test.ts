import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { GATEWARD_PATHNAME_HEADER } from "@/proxy";

const mocks = vi.hoisted(() => ({
  getCurrentSessionMock: vi.fn(),
  headersMock: vi.fn(),
  cookiesMock: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: mocks.headersMock,
  cookies: mocks.cookiesMock,
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    getCurrentSession: mocks.getCurrentSessionMock,
  };
});

import AuthenticatedAppLayout from "@/app/app/layout";

function makeSession(overrides?: {
  email?: string;
  emailVerifiedAt?: string | null;
}): AuthenticatedSession {
  return {
    sessionId: "sess-app-layout-test",
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: overrides?.email ?? "ops@gateward.dev",
      publicKeyBase64Url: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      planTier: "team",
      emailVerifiedAt:
        overrides?.emailVerifiedAt === undefined
          ? "2026-12-01T00:00:00.000Z"
          : overrides.emailVerifiedAt,
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  };
}

describe("AuthenticatedAppLayout /app/operator stealth guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPERATOR_EMAILS = "ops@gateward.dev";
    mocks.cookiesMock.mockResolvedValue({ get: () => undefined });
  });

  it("returns 404 (notFound) before streaming shell for unauthenticated /app/operator", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(null);
    mocks.headersMock.mockResolvedValueOnce(
      new Headers([[GATEWARD_PATHNAME_HEADER, "/app/operator"]]),
    );

    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("returns 404 (notFound) before streaming shell for regular authenticated users", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeSession({ email: "user@example.com" }),
    );
    mocks.headersMock.mockResolvedValueOnce(
      new Headers([[GATEWARD_PATHNAME_HEADER, "/app/operator"]]),
    );

    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("returns 404 (notFound) before streaming shell for unverified operator emails", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeSession({ email: "ops@gateward.dev", emailVerifiedAt: null }),
    );
    mocks.headersMock.mockResolvedValueOnce(
      new Headers([[GATEWARD_PATHNAME_HEADER, "/app/operator"]]),
    );

    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("redirects verified operators from /app/operator to /operator", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeSession({ email: "ops@gateward.dev" }),
    );
    mocks.headersMock.mockResolvedValueOnce(
      new Headers([[GATEWARD_PATHNAME_HEADER, "/app/operator"]]),
    );

    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow(
      "NEXT_REDIRECT:/operator",
    );
  });

  it("returns 404 (notFound) for unknown /app/operator/* subpaths even for verified operators", async () => {
    mocks.getCurrentSessionMock.mockResolvedValueOnce(
      makeSession({ email: "ops@gateward.dev" }),
    );
    mocks.headersMock.mockResolvedValueOnce(
      new Headers([[GATEWARD_PATHNAME_HEADER, "/app/operator/unknown"]]),
    );

    await expect(AuthenticatedAppLayout({ children: null })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });
});
