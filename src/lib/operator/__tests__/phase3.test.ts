import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceAuditEntry,
} from "@/lib/audit/governance";
import type { AuthenticatedSession } from "@/lib/auth/session";
import {
  formatOperatorAuditCsv,
  neutralizeCsvCell,
  verifyAllGovernanceAuditChains,
  verifyGroupedGovernanceAuditRows,
} from "@/lib/operator/audit-tools";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  extractEmailDomain,
  invalidateBlocklistCache,
  isEmailDomainBlocked,
  isIpHashBlocked,
  isValidIpLiteral,
  normalizeEmailDomain,
} from "@/lib/operator/blocklist";
import {
  isOperatorStepUpActive,
  requireOperatorStepUp,
} from "@/lib/operator/step-up";
import {
  operatorAddBlocklistSchema,
  operatorAuditExportQuerySchema,
  operatorBlocklistQuerySchema,
  operatorStepUpVerifySchema,
} from "@/lib/operator/validation";
import { hashIp } from "@/lib/security/ip-hash";

const mocks = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
  insertGovernanceAuditEventMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.queryMock,
  withTransaction: mocks.withTransactionMock,
}));

vi.mock("@/lib/db/governance-audit", () => ({
  insertGovernanceAuditEvent: mocks.insertGovernanceAuditEventMock,
}));

import { GET as auditExportGet } from "@/app/api/operator/audit/export/route";
import { POST as auditVerifyPost } from "@/app/api/operator/audit/verify/route";
import { GET as blocklistGet } from "@/app/api/operator/blocklist/route";
import { GET as stepUpStatusGet } from "@/app/api/operator/step-up/status/route";

const OPERATOR_UUID = "99999999-9999-4999-8999-999999999999";

function makeSession(overrides?: {
  email?: string;
  emailVerifiedAt?: string | null;
  operatorStepUpUntil?: string | null;
}): AuthenticatedSession {
  return {
    sessionId: "sess-p3",
    operatorStepUpUntil: overrides?.operatorStepUpUntil ?? null,
    user: {
      id: OPERATOR_UUID,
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

describe("Operator Phase 3 blocklist normalization & enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateBlocklistCache();
  });

  it("normalizes email domains and validates IPv4/IPv6 literals", () => {
    expect(normalizeEmailDomain("  @TempMail.Example  ")).toBe(
      "tempmail.example",
    );
    expect(extractEmailDomain("Alice+tag@Sub.Example.COM")).toBe(
      "sub.example.com",
    );
    expect(extractEmailDomain("invalid-email")).toBeNull();
    expect(isValidIpLiteral("203.0.113.42")).toBe(true);
    expect(isValidIpLiteral("2001:db8::1")).toBe(true);
    expect(isValidIpLiteral("not-an-ip")).toBe(false);
  });

  it("matches active blocked email domains and salted IP hashes when DATABASE_URL is configured", async () => {
    const prevDb = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    const blockedIpHash = hashIp("198.51.100.77");

    mocks.queryMock.mockResolvedValueOnce({
      rows: [
        { kind: "email_domain", value: "disposable.example" },
        { kind: "ip_hash", value: blockedIpHash },
      ],
    });

    try {
      expect(await isEmailDomainBlocked("Attacker@DISPOSABLE.example")).toBe(
        true,
      );
      expect(await isEmailDomainBlocked("user@legitimate.example")).toBe(false);
      expect(await isIpHashBlocked(blockedIpHash)).toBe(true);
      expect(await isIpHashBlocked(hashIp("198.51.100.88"))).toBe(false);
      // Cached within 5s TTL so only 1 query issued
      expect(mocks.queryMock).toHaveBeenCalledTimes(1);
    } finally {
      if (prevDb === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = prevDb;
      }
      invalidateBlocklistCache();
    }
  });

  it("validates blocklist query/add schemas and scrubs #fragment secrets from reasons", () => {
    expect(operatorBlocklistQuerySchema.parse({})).toEqual({
      include_revoked: false,
      kind: "all",
      limit: 50,
      offset: 0,
    });

    const parsedDomain = operatorAddBlocklistSchema.parse({
      kind: "email_domain",
      domain: "@EvilMail.Example",
      reason: "Spam links https://gateward.dev/d/123#secretKeyXYZ",
      expires_hours: 48,
    });
    expect(parsedDomain.kind).toBe("email_domain");
    if (parsedDomain.kind === "email_domain") {
      expect(parsedDomain.domain).toBe("evilmail.example");
    }
    expect(parsedDomain.reason).toContain("#[fragment-redacted]");
    expect(parsedDomain.reason).not.toContain("secretKeyXYZ");
  });
});

describe("Governance SHA-256 chain verifier & CSV export sanitization", () => {
  async function buildValidChain(
    scopeId: string,
    count: number,
  ): Promise<GovernanceAuditEntry[]> {
    const entries: GovernanceAuditEntry[] = [];
    let prev = GOVERNANCE_GENESIS_HASH;
    for (let i = 1; i <= count; i++) {
      const base = {
        seq: i,
        id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        scopeType: "user" as const,
        scopeId,
        actorUserId: OPERATOR_UUID,
        eventType: "operator.settings_updated",
        targetId: "system_settings:1",
        metadata: { step: i },
        ipHashPrefix: "abcdef012345",
        createdAt: `2026-12-02T10:00:0${i}.000Z`,
        prevEventHash: prev,
      };
      const eventHash = await computeGovernanceEventHash(base);
      entries.push({ ...base, eventHash });
      prev = eventHash;
    }
    return entries;
  }

  it("verifies intact grouped chains and detects metadata or link tampering", async () => {
    const chain = await buildValidChain(OPERATOR_UUID, 3);
    const validRes = await verifyGroupedGovernanceAuditRows(chain);
    expect(validRes.valid).toBe(true);
    expect(validRes.chains_checked).toBe(1);
    expect(validRes.events_checked).toBe(3);
    expect(validRes.broken_chains).toEqual([]);

    // Tamper metadata of event #2 -> SHA-256 mismatch
    const tamperedPayload = chain.map((entry, idx) =>
      idx === 1 ? { ...entry, metadata: { step: 999 } } : entry,
    );
    const tamperedRes = await verifyGroupedGovernanceAuditRows(tamperedPayload);
    expect(tamperedRes.valid).toBe(false);
    expect(tamperedRes.broken_chains).toHaveLength(1);
    expect(tamperedRes.broken_chains[0]?.broken_at_seq).toBe(2);

    // Tamper prevEventHash link of event #3 -> chain link mismatch
    const brokenLink = chain.map((entry, idx) =>
      idx === 2 ? { ...entry, prevEventHash: "f".repeat(64) } : entry,
    );
    const brokenLinkRes = await verifyGroupedGovernanceAuditRows(brokenLink);
    expect(brokenLinkRes.valid).toBe(false);
    expect(brokenLinkRes.broken_chains[0]?.broken_at_seq).toBe(3);

    // Deleted user account nulls `actor_user_id` via ON DELETE SET NULL -> intact user-scoped chain remains valid
    const nulledActorChain = chain.map((entry) => ({
      ...entry,
      actorUserId: null,
    }));
    const nulledRes = await verifyGroupedGovernanceAuditRows(nulledActorChain);
    expect(nulledRes.valid).toBe(true);

    // Tampered metadata on a nulled-actor event still fails
    const tamperedNulled = nulledActorChain.map((entry, idx) =>
      idx === 0 ? { ...entry, metadata: { step: 999 } } : entry,
    );
    const tamperedNulledRes =
      await verifyGroupedGovernanceAuditRows(tamperedNulled);
    expect(tamperedNulledRes.valid).toBe(false);
    expect(tamperedNulledRes.broken_chains[0]?.broken_at_seq).toBe(1);
  });

  it("verifies multi-page org and user chains via keyset pagination in verifyAllGovernanceAuditChains", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const orgChain = await buildValidChain(orgId, 3);
    const orgRows = orgChain.map((entry, idx) => ({
      ...entry,
      scopeType: "org" as const,
      actorUserId: idx === 1 ? "22222222-2222-4222-8222-222222222222" : OPERATOR_UUID,
    }));
    // Recompute valid hashes with org scope + distinct acting member UUIDs
    let prev = GOVERNANCE_GENESIS_HASH;
    for (const row of orgRows) {
      row.prevEventHash = prev;
      row.eventHash = await computeGovernanceEventHash(row);
      prev = row.eventHash;
    }
    const userRows = await buildValidChain(OPERATOR_UUID, 2);

    const allRows = [...orgRows, ...userRows].map((r) => ({
      id: r.id,
      seq: String(r.seq),
      scope_type: r.scopeType,
      scope_id: r.scopeId,
      actor_user_id: r.actorUserId,
      event_type: r.eventType,
      target_id: r.targetId,
      metadata_json: r.metadata,
      ip_hash: `${r.ipHashPrefix}${"0".repeat(52)}`,
      prev_event_hash: r.prevEventHash,
      event_hash: r.eventHash,
      created_at: new Date(r.createdAt),
    }));

    // Simulate keyset pagination with pageSize = 2 (pages of 2, 2, 1 rows)
    mocks.queryMock
      .mockResolvedValueOnce({ rows: allRows.slice(0, 2) })
      .mockResolvedValueOnce({ rows: allRows.slice(2, 4) })
      .mockResolvedValueOnce({ rows: allRows.slice(4, 5) });
    mocks.withTransactionMock.mockImplementationOnce(
      async (fn: (client: unknown) => Promise<void>) => fn({}),
    );

    const res = await verifyAllGovernanceAuditChains({
      operatorUserId: OPERATOR_UUID,
      ipHash: "a".repeat(64),
      pageSize: 2,
    });

    expect(res.valid).toBe(true);
    expect(res.chains_checked).toBe(2);
    expect(res.events_checked).toBe(5);
    expect(res.broken_chains).toEqual([]);
    expect(mocks.queryMock).toHaveBeenCalledTimes(3);
  });

  it("neutralizes CSV formula injection characters and formats RFC-4180 rows", () => {
    expect(neutralizeCsvCell("=CMD('calc')")).toBe(`"'=CMD('calc')"`);
    expect(neutralizeCsvCell("+SUM(A1)")).toBe(`"'+SUM(A1)"`);
    expect(neutralizeCsvCell("-1+1")).toBe(`"'-1+1"`);
    expect(neutralizeCsvCell("@evil")).toBe(`"'@evil"`);
    expect(neutralizeCsvCell('say "hi"')).toBe(`"say ""hi"""`);

    const csv = formatOperatorAuditCsv([
      {
        id: "evt-1",
        seq: 1,
        scope_type: "user",
        scope_id: OPERATOR_UUID,
        event_type: "operator.settings_updated",
        actor_user_id: OPERATOR_UUID,
        actor_email: "=cmd@example.com",
        target_id: "system_settings:1",
        metadata: { note: '+payload "quoted"' },
        ip_hash_prefix: "abcdef012345",
        prev_event_hash: GOVERNANCE_GENESIS_HASH,
        event_hash: "a".repeat(64),
        created_at: "2026-12-02T10:00:00.000Z",
      },
    ]);
    expect(csv).toContain(`"'=cmd@example.com"`);
    expect(csv.split("\r\n")).toHaveLength(2);
  });

  it("validates audit export query bounds", () => {
    expect(
      operatorAuditExportQuerySchema.parse({ format: "csv", limit: "5000" }),
    ).toEqual({ format: "csv", event_type: "all", limit: 5000 });

    expect(() =>
      operatorAuditExportQuerySchema.parse({ limit: "5001" }),
    ).toThrow();
  });
});

describe("Operator Phase 3 step-up enforcement & 404 non-operator guards", () => {
  it("enforces short-lived session step-up window and rejects absent/expired states with 403 STEP_UP_REQUIRED", async () => {
    const now = Date.UTC(2026, 11, 2, 12, 0, 0);
    const active = makeSession({
      operatorStepUpUntil: new Date(now + 5 * 60_000).toISOString(),
    });
    const expired = makeSession({
      operatorStepUpUntil: new Date(now - 1_000).toISOString(),
    });
    const absent = makeSession({ operatorStepUpUntil: null });

    expect(isOperatorStepUpActive(active, now)).toBe(true);
    expect(requireOperatorStepUp(active, now).ok).toBe(true);

    expect(isOperatorStepUpActive(expired, now)).toBe(false);
    const expiredCheck = requireOperatorStepUp(expired, now);
    expect(expiredCheck.ok).toBe(false);
    if (!expiredCheck.ok) {
      expect(expiredCheck.response.status).toBe(403);
      const body = (await expiredCheck.response.json()) as { code?: string };
      expect(body.code).toBe("STEP_UP_REQUIRED");
    }

    expect(requireOperatorStepUp(absent, now).ok).toBe(false);
  });

  it("validates step-up password verifier and passkey schemas cleanly", () => {
    const verifier = Buffer.alloc(32, 9).toString("base64url");
    expect(
      operatorStepUpVerifySchema.parse({
        mode: "password",
        passwordVerifier: verifier,
      }),
    ).toEqual({
      mode: "password",
      passwordVerifier: verifier,
    });

    expect(() =>
      operatorStepUpVerifySchema.parse({
        mode: "password",
        passwordVerifier: "too-short",
      }),
    ).toThrow();
  });

  it("returns uniform 404 for Bearer API keys and non-operators on Phase 3 routes", async () => {
    const bearerHeaders = { Authorization: "Bearer gw_live_testtoken12345" };

    expect(
      (
        await stepUpStatusGet(
          new Request("http://localhost:3000/api/operator/step-up/status", {
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await blocklistGet(
          new Request("http://localhost:3000/api/operator/blocklist", {
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await auditVerifyPost(
          new Request("http://localhost:3000/api/operator/audit/verify", {
            method: "POST",
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await auditExportGet(
          new Request("http://localhost:3000/api/operator/audit/export", {
            headers: bearerHeaders,
          }),
        )
      ).status,
    ).toBe(404);

    const env = { OPERATOR_EMAILS: "ops@gateward.dev" };
    const nonOp = await requireOperatorApiSession(
      new Request("http://localhost:3000/api/operator/blocklist"),
      env,
      async () => makeSession({ email: "member@gateward.dev" }),
    );
    expect(nonOp.ok).toBe(false);
    if (!nonOp.ok) expect(nonOp.response.status).toBe(404);
  });
});
