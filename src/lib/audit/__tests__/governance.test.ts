import { describe, expect, it } from "vitest";
import {
  canonicalJsonStringify,
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceAuditEntry,
  verifyGovernanceAuditChain,
} from "@/lib/audit/governance";

describe("Hash-Chained Governance Audit Log", () => {
  it("serializes JSON keys deterministically regardless of Postgres JSONB key order", () => {
    const a = canonicalJsonStringify({
      z: 1,
      a: { y: true, x: "hello" },
      m: [{ b: 2, a: 1 }],
    });
    const b = canonicalJsonStringify({
      m: [{ a: 1, b: 2 }],
      a: { x: "hello", y: true },
      z: 1,
    });
    expect(a).toBe(b);
  });

  it("verifies a multi-event governance chain and detects tampering", async () => {
    const scopeId = "11111111-1111-4111-8111-111111111111";
    const e1Base = {
      seq: 1,
      id: "a1111111-1111-4111-8111-111111111111",
      scopeType: "org" as const,
      scopeId,
      actorUserId: "22222222-2222-4222-8222-222222222222",
      eventType: "policy.updated",
      targetId: scopeId,
      metadata: { require_pin: true, max_ttl_seconds: 3600 },
      ipHashPrefix: "0123456789ab",
      createdAt: "2026-11-24T13:00:00.000Z",
      prevEventHash: GOVERNANCE_GENESIS_HASH,
    };
    const h1 = await computeGovernanceEventHash(e1Base);

    const e2Base = {
      seq: 2,
      id: "b2222222-2222-4222-8222-222222222222",
      scopeType: "org" as const,
      scopeId,
      actorUserId: "22222222-2222-4222-8222-222222222222",
      eventType: "member.revoked",
      targetId: "m-1",
      metadata: { prior_role: "member", target_user_id: "33333333-3333-4333-8333-333333333333" },
      ipHashPrefix: "0123456789ab",
      createdAt: "2026-11-24T13:05:00.000Z",
      prevEventHash: h1,
    };
    const h2 = await computeGovernanceEventHash(e2Base);

    const entries: GovernanceAuditEntry[] = [
      { ...e1Base, eventHash: h1 },
      { ...e2Base, eventHash: h2 },
    ];

    const validRes = await verifyGovernanceAuditChain(entries, "org", scopeId);
    expect(validRes.valid).toBe(true);
    expect(validRes.totalChecked).toBe(2);
    expect(validRes.headHash).toBe(h2);

    const tamperedEntries: GovernanceAuditEntry[] = [
      entries[0]!,
      { ...entries[1]!, eventType: "member.role_changed" },
    ];
    const invalidRes = await verifyGovernanceAuditChain(
      tamperedEntries,
      "org",
      scopeId,
    );
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.brokenAtSeq).toBe(2);
  });
});
