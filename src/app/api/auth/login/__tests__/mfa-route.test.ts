import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeTotpCode,
  encryptTotpSecret,
  generateTotpSecret,
  hashTotpBackupCode,
  normalizeTotpBackupCode,
  TOTP_PERIOD_SECONDS,
} from "@/lib/auth/totp";

const txQueryMock = vi.fn();
const createSessionMock = vi.fn();
const setSessionCookieMock = vi.fn();

vi.mock("@/lib/operator/blocklist", () => ({
  isIpHashBlocked: async () => false,
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { mfaChallengeVerifyIp: "mfaChallengeVerifyIp" },
  enforceIpRateLimit: async () => null,
}));

vi.mock("@/lib/sentinel/runtime", () => ({
  emitSentinelSignal: async () => undefined,
}));

vi.mock("@/lib/auth/session", () => ({
  createSession: (...args: unknown[]) => createSessionMock(...args),
  setSessionCookie: (...args: unknown[]) => setSessionCookieMock(...args),
}));

vi.mock("@/lib/db", () => ({
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

import { POST } from "@/app/api/auth/login/mfa/route";

const USER_ID = "00000000-0000-4000-8000-000000000001";

describe("POST /api/auth/login/mfa", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.IP_HASH_PEPPER = "test-pepper-000000000000000000000000";
    createSessionMock.mockResolvedValue({
      token: "sess-tok",
      expiresAt: new Date("2026-12-14T00:00:00Z"),
    });
  });

  it("verifies a valid 6-digit TOTP code and sets session cookie", async () => {
    const secret = generateTotpSecret();
    const encryptedSecret = await encryptTotpSecret(USER_ID, secret);
    const currentStep = Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS);
    const code = computeTotpCode(secret, currentStep);

    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: "chg-1",
            user_id: USER_ID,
            attempts: 0,
            expires_at: new Date(Date.now() + 300_000),
            consumed_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            email: "user@gateward.dev",
            public_key: Buffer.alloc(32, 1),
            encrypted_private_key: Buffer.alloc(48, 2),
            suspended_at: null,
            created_at: new Date("2026-12-01T00:00:00Z"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            secret_ciphertext: Buffer.from(encryptedSecret),
            enabled_at: new Date("2026-12-02T00:00:00Z"),
            last_used_step: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rows: [{ count: "8" }] });

    const req = new Request("https://gateward.dev/api/auth/login/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mfa_challenge_token: "challenge-token-1234567890",
        code,
      }),
    });

    const res = await POST(req);
    const json = (await res.json()) as {
      backup_code_used?: boolean;
      remaining_backup_codes?: number;
      user?: { id: string };
    };

    expect(res.status).toBe(200);
    expect(json.user?.id).toBe(USER_ID);
    expect(json.backup_code_used).toBe(false);
    expect(json.remaining_backup_codes).toBe(8);
    expect(setSessionCookieMock).toHaveBeenCalledTimes(1);
  });

  it("consumes a single-use backup code when TOTP code does not match", async () => {
    const secret = generateTotpSecret();
    const encryptedSecret = await encryptTotpSecret(USER_ID, secret);
    const rawBackup = "ABCDE-FGHJK";
    const backupHash = hashTotpBackupCode(
      USER_ID,
      normalizeTotpBackupCode(rawBackup)!,
    );

    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: "chg-2",
            user_id: USER_ID,
            attempts: 0,
            expires_at: new Date(Date.now() + 300_000),
            consumed_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            email: "user@gateward.dev",
            public_key: Buffer.alloc(32, 1),
            encrypted_private_key: Buffer.alloc(48, 2),
            suspended_at: null,
            created_at: new Date("2026-12-01T00:00:00Z"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            secret_ciphertext: Buffer.from(encryptedSecret),
            enabled_at: new Date("2026-12-02T00:00:00Z"),
            last_used_step: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ id: "bk-1", code_hash: backupHash }],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new Request("https://gateward.dev/api/auth/login/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mfa_challenge_token: "challenge-token-1234567890",
        code: rawBackup,
      }),
    });

    const res = await POST(req);
    const json = (await res.json()) as {
      backup_code_used?: boolean;
      remaining_backup_codes?: number;
    };

    expect(res.status).toBe(200);
    expect(json.backup_code_used).toBe(true);
    expect(json.remaining_backup_codes).toBe(0);
  });

  it("rejects invalid TOTP and invalid backup codes with 401 and decrements attempts", async () => {
    const secret = generateTotpSecret();
    const encryptedSecret = await encryptTotpSecret(USER_ID, secret);

    txQueryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: "chg-3",
            user_id: USER_ID,
            attempts: 1,
            expires_at: new Date(Date.now() + 300_000),
            consumed_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: USER_ID,
            email: "user@gateward.dev",
            public_key: Buffer.alloc(32, 1),
            encrypted_private_key: Buffer.alloc(48, 2),
            suspended_at: null,
            created_at: new Date("2026-12-01T00:00:00Z"),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            secret_ciphertext: Buffer.from(encryptedSecret),
            enabled_at: new Date("2026-12-02T00:00:00Z"),
            last_used_step: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] });

    const req = new Request("https://gateward.dev/api/auth/login/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mfa_challenge_token: "challenge-token-1234567890",
        code: "000000",
      }),
    });

    const res = await POST(req);
    const json = (await res.json()) as { attempts_remaining?: number };

    expect(res.status).toBe(401);
    expect(json.attempts_remaining).toBe(3);
    expect(setSessionCookieMock).not.toHaveBeenCalled();
  });
});
