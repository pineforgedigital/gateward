import { describe, expect, it } from "vitest";
import { verifyAuditChain } from "@/lib/audit/chain";
import { verifyGovernanceAuditChain } from "@/lib/audit/governance";
import { verifyCompliancePack } from "@/lib/receipts/compliance-pack";
import { verifySignedReceipt } from "@/lib/receipts/verify";
import {
  buildSampleAuditChain,
  buildSampleCompliancePack,
  buildSampleGovernanceChain,
  buildSampleSignedReceipt,
  bytesToHex,
  detectAuditExportKind,
  flipByteAt,
  parseAuditExportJson,
  parseGovernanceAuditExportJson,
} from "@/lib/verify/inspector";

describe("Interactive /verify Lab Helpers & Offline Audit Inspector", () => {
  it("parses valid sample audit chain JSON and passes live SHA-256 verification", async () => {
    const raw = await buildSampleAuditChain(false);
    expect(detectAuditExportKind(raw)).toBe("transfer");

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

  it("parses and verifies valid and tampered governance audit chains", async () => {
    const validRaw = await buildSampleGovernanceChain(false);
    expect(detectAuditExportKind(validRaw)).toBe("governance");

    const validParsed = parseGovernanceAuditExportJson(validRaw);
    expect(validParsed.ok).toBe(true);
    if (!validParsed.ok) return;

    expect(validParsed.entries).toHaveLength(4);
    const validRes = await verifyGovernanceAuditChain(validParsed.entries);
    expect(validRes.valid).toBe(true);
    expect(validRes.totalChecked).toBe(4);

    const tamperedRaw = await buildSampleGovernanceChain(true);
    const tamperedParsed = parseGovernanceAuditExportJson(tamperedRaw);
    expect(tamperedParsed.ok).toBe(true);
    if (!tamperedParsed.ok) return;

    const tamperedRes = await verifyGovernanceAuditChain(tamperedParsed.entries);
    expect(tamperedRes.valid).toBe(false);
    expect(tamperedRes.brokenAtSeq).toBe(3);
  });

  it("supports bare JSON arrays, rejects malformed JSON, and flips bytes non-destructively", () => {
    expect(parseAuditExportJson("{not json")).toMatchObject({ ok: false });
    expect(parseAuditExportJson('{"foo": 1}')).toMatchObject({ ok: false });
    expect(parseGovernanceAuditExportJson("{not json")).toMatchObject({
      ok: false,
    });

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

  it("generates locally signed Ed25519 receipt samples that pass valid verification and fail when tampered", async () => {
    const validRaw = await buildSampleSignedReceipt(false);
    const validRes = await verifySignedReceipt(JSON.parse(validRaw));
    expect(validRes.valid).toBe(true);
    expect(validRes.receiptType).toBe("transfer");

    const tamperedRaw = await buildSampleSignedReceipt(true);
    const tamperedRes = await verifySignedReceipt(JSON.parse(tamperedRaw));
    expect(tamperedRes.valid).toBe(false);
  });

  it("generates locally signed Ed25519 compliance pack samples that pass full verification and fail when tampered", async () => {
    const validRaw = await buildSampleCompliancePack(false);
    const validRes = await verifyCompliancePack(JSON.parse(validRaw));
    expect(validRes.valid).toBe(true);
    expect(validRes.packSignature.valid).toBe(true);
    expect(validRes.transferAuditChain.valid).toBe(true);
    expect(validRes.governanceAuditChain.valid).toBe(true);

    const tamperedRaw = await buildSampleCompliancePack(true);
    const tamperedRes = await verifyCompliancePack(JSON.parse(tamperedRaw));
    expect(tamperedRes.valid).toBe(false);
    expect(tamperedRes.packSignature.valid).toBe(false);
  });
});
