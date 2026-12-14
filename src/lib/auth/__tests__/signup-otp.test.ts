import { describe, expect, it, vi } from "vitest";
import { hashOtpCode } from "@/lib/auth/password";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import { renderSignupOtpEmail } from "@/lib/email/templates";

const {
  mockQuery,
  mockWithTransaction,
  mockSendEmail,
  mockGetEffectiveSystemSettings,
  mockIsIpHashBlocked,
  mockIsEmailDomainBlocked,
  mockEnforceIpRateLimit,
  mockCheckRateLimit,
  mockEnforcePow,
  mockCreateSession,
  mockSetSessionCookie,
} = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockWithTransaction: vi.fn(),
  mockSendEmail: vi.fn(),
  mockGetEffectiveSystemSettings: vi.fn(),
  mockIsIpHashBlocked: vi.fn(),
  mockIsEmailDomainBlocked: vi.fn(),
  mockEnforceIpRateLimit: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockEnforcePow: vi.fn(),
  mockCreateSession: vi.fn(),
  mockSetSessionCookie: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mockQuery,
  withTransaction: mockWithTransaction,
}));

vi.mock("@/lib/email/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/mailer")>();
  return {
    ...actual,
    sendEmail: mockSendEmail,
  };
});

vi.mock("@/lib/operator/auth", () => ({
  getEffectiveSystemSettingsForRequest: mockGetEffectiveSystemSettings,
}));

vi.mock("@/lib/operator/blocklist", () => ({
  isIpHashBlocked: mockIsIpHashBlocked,
  isEmailDomainBlocked: mockIsEmailDomainBlocked,
}));

vi.mock("@/lib/security/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/security/rate-limit")>();
  return {
    ...actual,
    enforceIpRateLimit: mockEnforceIpRateLimit,
    checkRateLimit: mockCheckRateLimit,
  };
});

vi.mock("@/lib/security/pow", () => ({
  enforcePow: mockEnforcePow,
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    createSession: mockCreateSession,
    setSessionCookie: mockSetSessionCookie,
  };
});

import { POST as signupOtpRequestPost } from "@/app/api/auth/signup/otp/request/route";
import { POST as signupOtpVerifyPost } from "@/app/api/auth/signup/otp/verify/route";
import { POST as signupCompletePost } from "@/app/api/auth/signup/route";

function setupAllowDefaults() {
  mockQuery.mockReset();
  mockWithTransaction.mockReset();
  mockSendEmail.mockReset();
  mockGetEffectiveSystemSettings.mockReset();
  mockIsIpHashBlocked.mockReset();
  mockIsEmailDomainBlocked.mockReset();
  mockEnforceIpRateLimit.mockReset();
  mockCheckRateLimit.mockReset();
  mockEnforcePow.mockReset();
  mockCreateSession.mockReset();
  mockSetSessionCookie.mockReset();

  mockGetEffectiveSystemSettings.mockResolvedValue({
    effective: { signupsPaused: false },
    operator: { isVerifiedOperator: false },
  });
  mockIsIpHashBlocked.mockResolvedValue(false);
  mockIsEmailDomainBlocked.mockResolvedValue(false);
  mockEnforceIpRateLimit.mockResolvedValue(null);
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    limit: 5,
    remaining: 4,
    retryAfterSeconds: 0,
  });
  mockEnforcePow.mockResolvedValue(null);
  mockSendEmail.mockResolvedValue(undefined);
}

describe("Section 1: 3-Step Email-OTP-First Signup", () => {
  it("renders a Crisp Light signup OTP email escaping HTML in first name", () => {
    const msg = renderSignupOtpEmail({
      to: "alice@example.com",
      firstName: "<Alice>",
      otpCode: "482910",
    });
    expect(msg.subject).toBe("482910: Verify your Gateward email");
    expect(msg.html).toContain("&lt;Alice&gt;");
    expect(msg.html).not.toContain("<Alice>");
    expect(msg.html).toContain("482910");
    expect(msg.text).toContain("482910");
  });

  it("Step 1 stops cleanly with already_registered=true when email exists", async () => {
    setupAllowDefaults();
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "existing-user-id" }] });

    const res = await signupOtpRequestPost(
      new Request("https://gateward.dev/api/auth/signup/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: "Alice",
          last_name: "Smith",
          email: "Alice@Example.com",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      already_registered: boolean;
      email: string;
    };
    expect(body.already_registered).toBe(true);
    expect(body.email).toBe("alice@example.com");
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Step 1 enforces the 60-second resend cooldown per email", async () => {
    setupAllowDefaults();
    const now = new Date("2026-12-03T12:00:30.000Z");
    const createdAt = new Date("2026-12-03T12:00:05.000Z"); // 25s ago -> 35s left
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // users check
      .mockResolvedValueOnce({
        rows: [{ created_at: createdAt, db_now: now }],
      }); // cooldown check

    const res = await signupOtpRequestPost(
      new Request("https://gateward.dev/api/auth/signup/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: "Alice",
          last_name: "Smith",
          email: "alice@example.com",
        }),
      }),
    );

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("35");
    const body = (await res.json()) as {
      code: string;
      retry_after_seconds: number;
    };
    expect(body.code).toBe("OTP_COOLDOWN");
    expect(body.retry_after_seconds).toBe(35);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("Step 1 generates a hashed 6-digit OTP and dispatches it via sendEmail", async () => {
    setupAllowDefaults();
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // users check
      .mockResolvedValueOnce({ rows: [] }); // cooldown check

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rowCount: 0, rows: [] }) // invalidate old
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: "11111111-1111-4111-8111-111111111111" }],
      });
    mockWithTransaction.mockImplementation(
      async (fn: (client: { query: typeof clientQuery }) => Promise<unknown>) =>
        fn({ query: clientQuery }),
    );

    const res = await signupOtpRequestPost(
      new Request("https://gateward.dev/api/auth/signup/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: "Jordan",
          last_name: "Taylor",
          email: "jordan@example.com",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      already_registered: boolean;
      expires_in_seconds: number;
      cooldown_seconds: number;
    };
    expect(body.ok).toBe(true);
    expect(body.already_registered).toBe(false);
    expect(body.expires_in_seconds).toBe(600);
    expect(body.cooldown_seconds).toBe(60);

    // Ensure code_hash stored in DB is an Argon2id hash, never the raw 6-digit OTP
    const insertParams = clientQuery.mock.calls[1]![1] as string[];
    expect(insertParams[3]).toMatch(/^\$argon2id\$/);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const sentMsg = mockSendEmail.mock.calls[0]![0] as {
      to: string;
      subject: string;
    };
    expect(sentMsg.to).toBe("jordan@example.com");
    expect(sentMsg.subject).toMatch(/^\d{6}: Verify your Gateward email$/);
  });

  it("Step 2 locks OTP after 5 incorrect attempts and issues a hashed token on valid OTP", async () => {
    setupAllowDefaults();
    const realOtp = "654321";
    const codeHash = await hashOtpCode(realOtp);

    // Case A: 5th bad attempt locks OTP
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "otp-1", code_hash: codeHash }],
    });
    const lockClientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: "otp-1",
            email: "jordan@example.com",
            first_name: "Jordan",
            last_name: "Taylor",
            code_hash: codeHash,
            attempts: 4,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });
    mockWithTransaction.mockImplementationOnce(
      async (
        fn: (client: { query: typeof lockClientQuery }) => Promise<unknown>,
      ) => fn({ query: lockClientQuery }),
    );

    const badRes = await signupOtpVerifyPost(
      new Request("https://gateward.dev/api/auth/signup/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "jordan@example.com",
          otp_code: "000000",
        }),
      }),
    );
    expect(badRes.status).toBe(401);
    const badBody = (await badRes.json()) as {
      code: string;
      attempts_remaining: number;
    };
    expect(badBody.code).toBe("OTP_LOCKED");
    expect(badBody.attempts_remaining).toBe(0);
    expect(lockClientQuery.mock.calls[1]![1]).toEqual(["otp-1", 5, true]);

    // Case B: Valid OTP issues single-use verification token (stored SHA-256 hashed)
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "otp-2", code_hash: codeHash }],
    });
    const okClientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            id: "otp-2",
            email: "jordan@example.com",
            first_name: "Jordan",
            last_name: "Taylor",
            code_hash: codeHash,
            attempts: 0,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });
    mockWithTransaction.mockImplementationOnce(
      async (
        fn: (client: { query: typeof okClientQuery }) => Promise<unknown>,
      ) => fn({ query: okClientQuery }),
    );

    const okRes = await signupOtpVerifyPost(
      new Request("https://gateward.dev/api/auth/signup/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "jordan@example.com",
          otp_code: realOtp,
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      signup_verification_token: string;
      first_name: string;
      last_name: string;
    };
    expect(okBody.ok).toBe(true);
    expect(okBody.first_name).toBe("Jordan");
    expect(okBody.last_name).toBe("Taylor");
    expect(okBody.signup_verification_token.length).toBeGreaterThanOrEqual(32);

    const storedTokenHash = (okClientQuery.mock.calls[1]![1] as string[])[1];
    expect(storedTokenHash).toBe(
      hashOpaqueToken(okBody.signup_verification_token),
    );
  });

  it("Step 3 atomically consumes signup_verification_token, sets email_verified_at & names, and rejects replay", async () => {
    setupAllowDefaults();
    const rawToken = Buffer.alloc(32, 9).toString("base64url");
    const validPayload = {
      email: "jordan@example.com",
      signup_verification_token: rawToken,
      auth_verifier: Buffer.alloc(32, 1).toString("base64url"),
      kdf_salt: Buffer.alloc(16, 2).toString("base64url"),
      public_key: Buffer.alloc(32, 3).toString("base64url"),
      encrypted_private_key: Buffer.alloc(64, 4).toString("base64url"),
      recovery_encrypted_private_key: Buffer.alloc(64, 5).toString("base64url"),
      tos_accepted: true,
    };

    const now = new Date("2026-12-03T12:05:00.000Z");
    const okClientQuery = vi
      .fn()
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "otp-2",
            email: "jordan@example.com",
            first_name: "Jordan",
            last_name: "Taylor",
          },
        ],
      })
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: "user-123",
            email: "jordan@example.com",
            first_name: "Jordan",
            last_name: "Taylor",
            public_key: Buffer.alloc(32, 3),
            email_verified_at: now,
            created_at: now,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    mockWithTransaction.mockImplementationOnce(
      async (
        fn: (client: { query: typeof okClientQuery }) => Promise<unknown>,
      ) => fn({ query: okClientQuery }),
    );
    mockCreateSession.mockResolvedValueOnce({
      token: "session-token",
      expiresAt: new Date("2026-12-10T12:05:00.000Z"),
    });

    const createRes = await signupCompletePost(
      new Request("https://gateward.dev/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      }),
    );

    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      user: {
        id: string;
        email: string;
        firstName: string;
        lastName: string;
        emailVerifiedAt: string;
      };
    };
    expect(createdBody.user.firstName).toBe("Jordan");
    expect(createdBody.user.lastName).toBe("Taylor");
    expect(createdBody.user.emailVerifiedAt).toBe(now.toISOString());

    const consumeSql = okClientQuery.mock.calls[0]![0] as string;
    expect(consumeSql).toContain("UPDATE signup_email_otps");
    expect(consumeSql).toContain("consumed_at IS NULL");

    const insertUserSql = okClientQuery.mock.calls[1]![0] as string;
    expect(insertUserSql).toContain("email_verified_at");
    expect(insertUserSql).toContain("terms_accepted_at");

    // Replaying the same token (0 rows updated) must be rejected with 401 INVALID_SIGNUP_TOKEN
    const replayClientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });
    mockWithTransaction.mockImplementationOnce(
      async (
        fn: (client: { query: typeof replayClientQuery }) => Promise<unknown>,
      ) => fn({ query: replayClientQuery }),
    );

    const replayRes = await signupCompletePost(
      new Request("https://gateward.dev/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      }),
    );
    expect(replayRes.status).toBe(401);
    const replayBody = (await replayRes.json()) as { code: string };
    expect(replayBody.code).toBe("INVALID_SIGNUP_TOKEN");
  });
});
