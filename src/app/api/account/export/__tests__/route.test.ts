import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeBase64Url } from "@/lib/crypto";

const getCurrentSessionMock = vi.fn();
const queryMock = vi.fn();
const txQueryMock = vi.fn();
const insertGovernanceAuditMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@/lib/auth/session", () => ({
  getCurrentSession: () => getCurrentSessionMock(),
}));

vi.mock("@/lib/security/rate-limit", () => ({
  RATE_LIMITS: { accountExport: "accountExport" },
  enforceUserRateLimit: async () => null,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: (...args: unknown[]) =>
    insertGovernanceAuditMock(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  withTransaction: async (
    fn: (client: { query: typeof txQueryMock }) => Promise<unknown>,
  ) => fn({ query: txQueryMock }),
}));

import { GET } from "@/app/api/account/export/route";

describe("GET /api/account/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.IP_HASH_PEPPER = "test-pepper-000000000000000000000000";
  });

  it("returns 401 when unauthenticated", async () => {
    getCurrentSessionMock.mockResolvedValue(null);
    const res = await GET(new Request("https://gateward.dev/api/account/export"));
    expect(res.status).toBe(401);
  });

  it("exports non-secret account metadata JSON with zero private key or hash fields", async () => {
    const publicKeyB64 = encodeBase64Url(new Uint8Array(32).fill(7));
    getCurrentSessionMock.mockResolvedValue({
      sessionId: "sess-1",
      user: {
        id: "user-1",
        email: "alice@gateward.dev",
        planTier: "team",
        publicKeyBase64Url: publicKeyB64,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    });

    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            first_name: "Alice",
            last_name: "Vance",
            email_verified_at: new Date("2026-12-01T00:01:00Z"),
            vault_auto_lock_minutes: 60,
            notify_on_transfer_viewed: true,
            notify_on_transfer_burned: true,
            notify_on_dropbox_submission: true,
            notify_on_attestation_completed: true,
            notify_on_room_item: true,
            notify_on_expiry_summary: false,
            emergency_kit_saved_at: null,
            recovery_key_rotated_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ enabled_at: new Date("2026-12-02T00:00:00Z") }] })
      .mockResolvedValueOnce({ rows: [{ unused_count: "8" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            transfers_count: "2",
            dropboxes_count: "1",
            rooms_count: "0",
            matters_count: "1",
            contacts_count: "0",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await GET(new Request("https://gateward.dev/api/account/export"));
    const bodyText = await res.text();
    const parsed = JSON.parse(bodyText) as {
      account?: { email: string; plan_tier: string; key_fingerprint: string };
      security?: { totp_enabled: boolean; unused_backup_codes: number };
    };

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain(
      "gateward-account-metadata-",
    );
    expect(parsed.account?.email).toBe("alice@gateward.dev");
    expect(parsed.account?.plan_tier).toBe("team");
    expect(parsed.security?.totp_enabled).toBe(true);
    expect(parsed.security?.unused_backup_codes).toBe(8);
    expect(bodyText).not.toContain("password_verifier_hash");
    expect(bodyText).not.toContain("encrypted_private_key");
    expect(bodyText).not.toContain("recovery_encrypted_private_key");
    expect(insertGovernanceAuditMock).toHaveBeenCalledTimes(1);

    const workspaceCountsCall = queryMock.mock.calls.find(
      (call) =>
        typeof call[0] === "string" && call[0].includes("AS matters_count"),
    );
    expect(workspaceCountsCall?.[0]).toContain(
      "FROM matters WHERE creator_user_id = $1",
    );
    expect(workspaceCountsCall?.[0]).toContain(
      "FROM contacts WHERE user_id = $1",
    );
  });
});
