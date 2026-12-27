import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  resolveAuthContextMock: vi.fn(),
  assertApiKeyOrgAccessMock: vi.fn(),
  assertOrgMemberMfaMock: vi.fn(),
  verifyRoomSessionTokenMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: vi.fn(),
}));

vi.mock("@/lib/auth/context", () => ({
  resolveAuthContext: mocks.resolveAuthContextMock,
  assertApiKeyOrgAccess: mocks.assertApiKeyOrgAccessMock,
}));

vi.mock("@/lib/orgs/mfa-enforcement", () => ({
  assertOrgMemberMfa: mocks.assertOrgMemberMfaMock,
}));

vi.mock("@/lib/rooms/session-token", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rooms/session-token")>(
    "@/lib/rooms/session-token",
  );
  return {
    ...actual,
    verifyRoomSessionToken: mocks.verifyRoomSessionTokenMock,
  };
});

vi.mock("@/lib/storage/s3", () => ({
  deleteRoomPrefixObjects: vi.fn(),
}));

import { CUSTOM_ORG_ID_HEADER } from "@/lib/orgs/domains";
import { authorizeRoomActor } from "@/lib/rooms/auth";
import { ROOM_TOKEN_HEADER } from "@/lib/rooms/session-token";

const ROOM_ID = "44444444-4444-4444-8444-444444444444";
const ORG_ID = "55555555-5555-4555-8555-555555555555";

function activeRoomRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ROOM_ID,
    creator_user_id: "host-user-1",
    organization_id: null,
    storage_org_id: null,
    status: "active",
    guest_uploads_paused: false,
    encrypted_room_meta: Buffer.from([1, 2]),
    access_verifier_hash: "hash",
    pin_required: false,
    pin_salt: null,
    pin_verifier_hash: null,
    pin_key_mode: "gate_only",
    wrapped_content_pin_key: null,
    token_epoch: 3,
    pin_failed_attempts: 0,
    max_items: 20,
    max_total_bytes: "1000000",
    used_bytes: "0",
    expires_at: new Date(Date.now() + 60_000),
    burned_at: null,
    storage_purged_at: null,
    created_at: new Date(),
    ...overrides,
  };
}

describe("rooms/auth authorizeRoomActor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveAuthContextMock.mockResolvedValue({
      ok: true,
      auth: { user: { id: "host-user-1" }, via: "session", apiKey: null },
    });
    mocks.assertApiKeyOrgAccessMock.mockReturnValue(null);
    mocks.assertOrgMemberMfaMock.mockResolvedValue(null);
    mocks.verifyRoomSessionTokenMock.mockReturnValue(true);
  });

  it("returns 410 for missing, expired, or cross-tenant custom-domain mismatch rooms", async () => {
    mocks.queryMock.mockResolvedValueOnce({ rows: [] });
    const missing = await authorizeRoomActor(new Request("http://localhost"), ROOM_ID);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.response.status).toBe(410);

    mocks.queryMock.mockResolvedValueOnce({
      rows: [activeRoomRow({ expires_at: new Date(Date.now() - 1000) })],
    });
    const expired = await authorizeRoomActor(new Request("http://localhost"), ROOM_ID);
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.response.status).toBe(410);

    mocks.queryMock.mockResolvedValueOnce({
      rows: [activeRoomRow({ organization_id: ORG_ID })],
    });
    const mismatch = await authorizeRoomActor(
      new Request("http://localhost", {
        headers: { [CUSTOM_ORG_ID_HEADER]: "other-org" },
      }),
      ROOM_ID,
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.response.status).toBe(410);
  });

  it("validates guest X-Gateward-Room-Token against token_epoch and rejects invalid tokens with 401", async () => {
    mocks.queryMock.mockResolvedValueOnce({ rows: [activeRoomRow()] });
    mocks.verifyRoomSessionTokenMock.mockReturnValueOnce(false);
    const rejected = await authorizeRoomActor(
      new Request("http://localhost", {
        headers: { [ROOM_TOKEN_HEADER]: "stale-token" },
      }),
      ROOM_ID,
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.response.status).toBe(401);
    expect(mocks.verifyRoomSessionTokenMock).toHaveBeenCalledWith(
      "stale-token",
      ROOM_ID,
      { expectedEpoch: 3 },
    );

    mocks.queryMock.mockResolvedValueOnce({ rows: [activeRoomRow()] });
    mocks.verifyRoomSessionTokenMock.mockReturnValueOnce(true);
    const accepted = await authorizeRoomActor(
      new Request("http://localhost", {
        headers: { [ROOM_TOKEN_HEADER]: "good-token" },
      }),
      ROOM_ID,
    );
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.role).toBe("guest");
      expect(accepted.userId).toBeNull();
    }
  });

  it("enforces host ownership/key-envelope membership (403) and org MFA policy", async () => {
    // Non-creator personal room
    mocks.queryMock.mockResolvedValueOnce({
      rows: [activeRoomRow({ creator_user_id: "someone-else" })],
    });
    const forbidden = await authorizeRoomActor(new Request("http://localhost"), ROOM_ID);
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) expect(forbidden.response.status).toBe(403);

    // Org room with active envelope but missing MFA
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [activeRoomRow({ organization_id: ORG_ID })],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ ok: 1 }] });
    mocks.assertOrgMemberMfaMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "ORG_MFA_REQUIRED" }), { status: 403 }),
    );
    const mfaBlocked = await authorizeRoomActor(new Request("http://localhost"), ROOM_ID);
    expect(mfaBlocked.ok).toBe(false);
    if (!mfaBlocked.ok) expect(mfaBlocked.response.status).toBe(403);

    // Org room authorized host
    mocks.queryMock
      .mockResolvedValueOnce({
        rows: [activeRoomRow({ organization_id: ORG_ID })],
      })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ ok: 1 }] });
    const hostOk = await authorizeRoomActor(new Request("http://localhost"), ROOM_ID);
    expect(hostOk.ok).toBe(true);
    if (hostOk.ok) {
      expect(hostOk.role).toBe("host");
      expect(hostOk.userId).toBe("host-user-1");
    }
  });
});
