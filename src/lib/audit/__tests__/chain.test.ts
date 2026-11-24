import { describe, expect, it } from "vitest";
import {
  AUDIT_GENESIS_HASH,
  type AuditChainEntry,
  buildAuditCanonicalString,
  computeAuditEventHash,
  verifyAuditChain,
} from "../chain";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

async function buildEvent(
  partial: Omit<AuditChainEntry, "eventHash">,
): Promise<AuditChainEntry> {
  const eventHash = await computeAuditEventHash(partial);
  return {
    ...partial,
    eventHash,
  };
}

describe("Audit Log SHA-256 Hash Chain", () => {
  it("builds deterministic canonical strings and verifies a multi-event chain", async () => {
    const e1 = await buildEvent({
      seq: 1,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      chainUserId: USER_A,
      transferId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      actorUserId: USER_A,
      eventType: "created",
      ipHashPrefix: "abcdef123456",
      createdAt: "2026-11-23T20:00:00.123Z",
      prevEventHash: AUDIT_GENESIS_HASH,
    });

    expect(buildAuditCanonicalString(e1)).toBe(
      `gateward-audit-v1|1|aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1|bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1|${USER_A}|created|abcdef123456|2026-11-23T20:00:00.123Z|${AUDIT_GENESIS_HASH}`,
    );

    const e2 = await buildEvent({
      seq: 2,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
      chainUserId: USER_A,
      transferId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      actorUserId: null,
      eventType: "revealed",
      ipHashPrefix: "fedcba654321",
      createdAt: "2026-11-23T20:05:00.000Z",
      prevEventHash: e1.eventHash,
    });

    const e3 = await buildEvent({
      seq: 3,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
      chainUserId: USER_A,
      transferId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      actorUserId: null,
      eventType: "burned_auto",
      ipHashPrefix: "fedcba654321",
      createdAt: "2026-11-23T20:05:01.050Z",
      prevEventHash: e2.eventHash,
    });

    const result = await verifyAuditChain([e2, e3, e1], USER_A);
    expect(result.valid).toBe(true);
    expect(result.ownChainChecked).toBe(3);
    expect(result.peerChecked).toBe(0);
    expect(result.headHash).toBe(e3.eventHash);
    expect(result.brokenAtSeq).toBeNull();
  });

  it("detects row field tampering, timestamp modification, and deleted middle links", async () => {
    const e1 = await buildEvent({
      seq: 10,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10",
      chainUserId: USER_A,
      transferId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb10",
      actorUserId: USER_A,
      eventType: "created",
      ipHashPrefix: "112233445566",
      createdAt: "2026-11-23T18:00:00.000Z",
      prevEventHash: AUDIT_GENESIS_HASH,
    });
    const e2 = await buildEvent({
      seq: 11,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11",
      chainUserId: USER_A,
      transferId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb10",
      actorUserId: null,
      eventType: "failed_pin",
      ipHashPrefix: "665544332211",
      createdAt: "2026-11-23T18:01:00.000Z",
      prevEventHash: e1.eventHash,
    });
    const e3 = await buildEvent({
      seq: 12,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12",
      chainUserId: USER_A,
      transferId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb10",
      actorUserId: USER_A,
      eventType: "burned_manual",
      ipHashPrefix: "112233445566",
      createdAt: "2026-11-23T18:02:00.000Z",
      prevEventHash: e2.eventHash,
    });

    // Mutate eventType without recomputing hash
    const tamperedType = [
      e1,
      { ...e2, eventType: "revealed" },
      e3,
    ];
    const rType = await verifyAuditChain(tamperedType, USER_A);
    expect(rType.valid).toBe(false);
    expect(rType.brokenAtSeq).toBe(11);

    // Mutate timestamp without recomputing hash
    const tamperedTs = [
      e1,
      e2,
      { ...e3, createdAt: "2026-11-23T18:02:00.001Z" },
    ];
    const rTs = await verifyAuditChain(tamperedTs, USER_A);
    expect(rTs.valid).toBe(false);
    expect(rTs.brokenAtSeq).toBe(12);

    // Delete middle row (e2)
    const deletedMiddle = [e1, e3];
    const rDeleted = await verifyAuditChain(deletedMiddle, USER_A);
    expect(rDeleted.valid).toBe(false);
    expect(rDeleted.brokenAtSeq).toBe(12);
  });

  it("verifies peer-owned contact_drop events separately from own chain continuity", async () => {
    const own1 = await buildEvent({
      seq: 1,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
      chainUserId: USER_A,
      transferId: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
      actorUserId: USER_A,
      eventType: "created",
      ipHashPrefix: "aabbccddeeff",
      createdAt: "2026-11-23T19:00:00.000Z",
      prevEventHash: AUDIT_GENESIS_HASH,
    });

    // Incoming contact drop owned by Peer B's chain (does not chain onto USER_A)
    const peerEvent = await buildEvent({
      seq: 2,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02",
      chainUserId: USER_B,
      transferId: "dddddddd-dddd-4ddd-8ddd-dddddddddd02",
      actorUserId: USER_B,
      eventType: "created",
      ipHashPrefix: "001122334455",
      createdAt: "2026-11-23T19:01:00.000Z",
      prevEventHash: "f".repeat(64),
    });

    const own2 = await buildEvent({
      seq: 3,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03",
      chainUserId: USER_A,
      transferId: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
      actorUserId: null,
      eventType: "revealed",
      ipHashPrefix: "554433221100",
      createdAt: "2026-11-23T19:02:00.000Z",
      prevEventHash: own1.eventHash,
    });

    const res = await verifyAuditChain([own1, peerEvent, own2], USER_A);
    expect(res.valid).toBe(true);
    expect(res.ownChainChecked).toBe(2);
    expect(res.peerChecked).toBe(1);
    expect(res.headHash).toBe(own2.eventHash);
  });
});
