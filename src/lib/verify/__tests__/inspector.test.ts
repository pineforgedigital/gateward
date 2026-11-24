import { describe, expect, it } from "vitest";
import { verifyAuditChain } from "@/lib/audit/chain";
import {
  buildSampleAuditChain,
  bytesToHex,
  flipByteAt,
  parseAuditExportJson,
} from "@/lib/verify/inspector";

describe("Interactive /verify Lab Helpers & Offline Audit Inspector", () => {
  it("parses valid sample audit chain JSON and passes live SHA-256 verification", async () => {
    const raw = await buildSampleAuditChain(false);
    const parsed = parseAuditExportJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.entries).toHaveLength(4);
    const result = await verifyAuditChain(parsed.entries);
    expect(result.valid).toBe(true);
    expect(result.totalChecked).toBe(4);
    expect(result.brokenAtSeq).toBeNull();
  });

  it("pinpoints exact broken seq on a tampered sample audit chain", async () => {
    const raw = await buildSampleAuditChain(true);
    const parsed = parseAuditExportJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = await verifyAuditChain(parsed.entries);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
  });

  it("supports bare JSON arrays, rejects malformed JSON, and flips bytes non-destructively", () => {
    expect(parseAuditExportJson("{not json")).toMatchObject({ ok: false });
    expect(parseAuditExportJson('{"foo": 1}')).toMatchObject({ ok: false });

    const bareValid = parseAuditExportJson(
      JSON.stringify([
        {
          seq: 1,
          id: "abc",
          chainUserId: null,
          transferId: null,
          actorUserId: null,
          eventType: "created",
          ipHashPrefix: "000000000000",
          createdAt: "2026-11-23T00:00:00.000Z",
          prevEventHash: "0".repeat(64),
          eventHash: "f".repeat(64),
        },
      ]),
    );
    expect(bareValid.ok).toBe(true);

    const original = new Uint8Array([0x10, 0x20, 0x30]);
    const tampered = flipByteAt(original, 1);
    expect(original[1]).toBe(0x20);
    expect(tampered[1]).toBe(0x21);
    expect(bytesToHex(original)).toBe("10 20 30");
  });
});
