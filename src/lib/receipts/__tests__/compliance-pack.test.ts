import { describe, expect, it } from "vitest";
import {
  AUDIT_GENESIS_HASH,
  type AuditChainEntry,
  computeAuditEventHash,
} from "@/lib/audit/chain";
import {
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceAuditEntry,
} from "@/lib/audit/governance";
import {
  COMPLIANCE_PACK_SCHEMA,
  type CompliancePackGovernanceAuditEvent,
  type CompliancePackTransferAuditEvent,
  verifyCompliancePack,
} from "../compliance-pack";
import {
  getReceiptPublicKeyInfo,
  signCompliancePack,
  signTransferAttestation,
} from "../ed25519";
import {
  computeAttestationEnvelopeHash,
  STANDARD_ATTESTATION_STATEMENT,
} from "../verify";

const TEST_ENV: Record<string, string> = {
  NODE_ENV: "test",
  IP_HASH_PEPPER: "compliance-pack-test-pepper",
};

async function buildSignedTestPack() {
  const userId = "11111111-1111-4111-8111-111111111111";
  const txId = "22222222-2222-4222-8222-222222222222";
  const now1 = "2026-11-26T20:00:00.000Z";
  const now2 = "2026-11-26T20:05:00.000Z";

  const txE1Base: Omit<AuditChainEntry, "eventHash"> = {
    seq: 1,
    id: "33333333-3333-4333-8333-333333333331",
    chainUserId: userId,
    transferId: txId,
    actorUserId: userId,
    eventType: "created",
    ipHashPrefix: "aabbccddeeff",
    createdAt: now1,
    prevEventHash: AUDIT_GENESIS_HASH,
  };
  const txE1Hash = await computeAuditEventHash(txE1Base);

  const txE2Base: Omit<AuditChainEntry, "eventHash"> = {
    seq: 2,
    id: "33333333-3333-4333-8333-333333333332",
    chainUserId: userId,
    transferId: txId,
    actorUserId: null,
    eventType: "attested",
    ipHashPrefix: "112233445566",
    createdAt: now2,
    prevEventHash: txE1Hash,
  };
  const txE2Hash = await computeAuditEventHash(txE2Base);

  const txEvents: CompliancePackTransferAuditEvent[] = [
    {
      seq: txE1Base.seq,
      id: txE1Base.id,
      chain_user_id: txE1Base.chainUserId,
      transfer_id: txE1Base.transferId,
      actor_user_id: txE1Base.actorUserId,
      event_type: txE1Base.eventType,
      ip_hash_prefix: txE1Base.ipHashPrefix,
      prev_event_hash: txE1Base.prevEventHash,
      event_hash: txE1Hash,
      created_at: txE1Base.createdAt,
    },
    {
      seq: txE2Base.seq,
      id: txE2Base.id,
      chain_user_id: txE2Base.chainUserId,
      transfer_id: txE2Base.transferId,
      actor_user_id: txE2Base.actorUserId,
      event_type: txE2Base.eventType,
      ip_hash_prefix: txE2Base.ipHashPrefix,
      prev_event_hash: txE2Base.prevEventHash,
      event_hash: txE2Hash,
      created_at: txE2Base.createdAt,
    },
  ];

  const gov1Base: Omit<GovernanceAuditEntry, "eventHash"> = {
    seq: 1,
    id: "44444444-4444-4444-8444-444444444441",
    scopeType: "user",
    scopeId: userId,
    actorUserId: userId,
    eventType: "compliance.pack_exported",
    targetId: userId,
    metadata: { scope_type: "user" },
    ipHashPrefix: "aabbccddeeff",
    createdAt: now2,
    prevEventHash: GOVERNANCE_GENESIS_HASH,
  };
  const gov1Hash = await computeGovernanceEventHash(gov1Base);

  const govEvents: CompliancePackGovernanceAuditEvent[] = [
    {
      seq: gov1Base.seq,
      id: gov1Base.id,
      scope_type: gov1Base.scopeType,
      scope_id: gov1Base.scopeId,
      actor_user_id: gov1Base.actorUserId,
      event_type: gov1Base.eventType,
      target_id: gov1Base.targetId,
      metadata: gov1Base.metadata,
      ip_hash_prefix: gov1Base.ipHashPrefix,
      prev_event_hash: gov1Base.prevEventHash,
      event_hash: gov1Hash,
      created_at: gov1Base.createdAt,
    },
  ];

  const payloadSha = "a".repeat(64);
  const step1 = await signTransferAttestation(
    {
      version: "gateward-attestation-v1",
      transfer_id: txId,
      payload_sha256_hex: payloadSha,
      statement_text: STANDARD_ATTESTATION_STATEMENT,
      signer_label: "Signer One",
      attested_at: now1,
      issued_at: now1,
      attestation_step: 1,
      required_attestation_count: 2,
      previous_attestation_hash: null,
    },
    TEST_ENV,
  );
  const step1Hash = await computeAttestationEnvelopeHash(step1);
  const step2 = await signTransferAttestation(
    {
      version: "gateward-attestation-v1",
      transfer_id: txId,
      payload_sha256_hex: payloadSha,
      statement_text: STANDARD_ATTESTATION_STATEMENT,
      signer_label: "Signer Two",
      attested_at: now2,
      issued_at: now2,
      attestation_step: 2,
      required_attestation_count: 2,
      previous_attestation_hash: step1Hash,
    },
    TEST_ENV,
  );

  const keyInfo = await getReceiptPublicKeyInfo(TEST_ENV);
  const signedPack = await signCompliancePack(
    {
      schema: COMPLIANCE_PACK_SCHEMA,
      exported_at: now2,
      scope_type: "user",
      scope_id: userId,
      window_from: null,
      window_to: null,
      policy_snapshot: null,
      receipt_keys: [keyInfo],
      transfer_audit_chain: {
        anchored_from_genesis: true,
        truncated: false,
        event_count: txEvents.length,
        head_hash: txE2Hash,
        events: txEvents,
      },
      governance_audit_chain: {
        anchored_from_genesis: true,
        truncated: false,
        event_count: govEvents.length,
        head_hash: gov1Hash,
        events: govEvents,
      },
      attestations: [step1, step2],
      attestations_truncated: false,
    },
    TEST_ENV,
  );

  return { signedPack, keyInfo, step1, step2, txId, payloadSha, now1, now2 };
}

describe("Auditor Compliance Pack (`gateward-compliance-pack-v1`)", () => {
  it("verifies a valid genesis-anchored compliance pack and multi-party attestation chain offline", async () => {
    const { signedPack, keyInfo } = await buildSignedTestPack();
    const res = await verifyCompliancePack(signedPack, keyInfo.public_key_raw);

    expect(res.valid).toBe(true);
    expect(res.packSignature.valid).toBe(true);
    expect(res.transferAuditChain.valid).toBe(true);
    expect(res.transferAuditChain.anchoredFromGenesis).toBe(true);
    expect(res.transferAuditChain.checkedCount).toBe(2);
    expect(res.governanceAuditChain.valid).toBe(true);
    expect(res.governanceAuditChain.anchoredFromGenesis).toBe(true);
    expect(res.governanceAuditChain.checkedCount).toBe(1);
    expect(res.attestations.valid).toBe(true);
    expect(res.attestations.checkedCount).toBe(2);
    expect(res.attestations.multiStepTransfers).toBe(1);
  });

  it("verifies a contiguous non-genesis windowed chain and rejects false genesis anchor claims", async () => {
    const { signedPack } = await buildSignedTestPack();
    const windowedEvents = signedPack.pack.transfer_audit_chain.events.slice(1);

    const validWindowPack = await signCompliancePack(
      {
        ...signedPack.pack,
        transfer_audit_chain: {
          anchored_from_genesis: false,
          truncated: false,
          event_count: windowedEvents.length,
          head_hash: windowedEvents[0]!.event_hash,
          events: windowedEvents,
        },
      },
      TEST_ENV,
    );
    const validWindowRes = await verifyCompliancePack(validWindowPack);
    expect(validWindowRes.valid).toBe(true);
    expect(validWindowRes.transferAuditChain.anchoredFromGenesis).toBe(false);

    const lyingGenesisPack = await signCompliancePack(
      {
        ...signedPack.pack,
        transfer_audit_chain: {
          anchored_from_genesis: true,
          truncated: false,
          event_count: windowedEvents.length,
          head_hash: windowedEvents[0]!.event_hash,
          events: windowedEvents,
        },
      },
      TEST_ENV,
    );
    const lyingRes = await verifyCompliancePack(lyingGenesisPack);
    expect(lyingRes.valid).toBe(false);
    expect(lyingRes.transferAuditChain.valid).toBe(false);
    expect(lyingRes.transferAuditChain.reason).toContain("GENESIS");
  });

  it("detects tampered top-level Ed25519 pack signature", async () => {
    const { signedPack } = await buildSignedTestPack();
    const tampered = structuredClone(signedPack);
    (tampered.pack as { exported_at: string }).exported_at =
      "2026-11-26T20:09:00.000Z";

    const res = await verifyCompliancePack(tampered);
    expect(res.valid).toBe(false);
    expect(res.packSignature.valid).toBe(false);
  });

  it("detects tampered transfer and governance audit chain events", async () => {
    const { signedPack } = await buildSignedTestPack();

    const tamperedTxPack = structuredClone(signedPack);
    (
      tamperedTxPack.pack.transfer_audit_chain.events[0] as {
        event_type: string;
      }
    ).event_type = "downloaded";
    const txRes = await verifyCompliancePack(tamperedTxPack);
    expect(txRes.valid).toBe(false);
    expect(txRes.transferAuditChain.valid).toBe(false);
    expect(txRes.transferAuditChain.brokenAtSeq).toBe(1);

    const tamperedGovPack = structuredClone(signedPack);
    (
      tamperedGovPack.pack.governance_audit_chain.events[0] as {
        event_type: string;
      }
    ).event_type = "policy.updated";
    const govRes = await verifyCompliancePack(tamperedGovPack);
    expect(govRes.valid).toBe(false);
    expect(govRes.governanceAuditChain.valid).toBe(false);
    expect(govRes.governanceAuditChain.brokenAtSeq).toBe(1);
  });

  it("detects tampered attestation signature, broken step link hash, and payload digest mismatch", async () => {
    const { signedPack, txId, now2, step1Hash } = {
      ...(await buildSignedTestPack()),
      step1Hash: "b".repeat(64),
    };

    // 1) Tampered attestation signature
    const badSigPack = structuredClone(signedPack);
    (
      badSigPack.pack.attestations[0]!.receipt as { signer_label: string }
    ).signer_label = "Forged Signer";
    const badSigRes = await verifyCompliancePack(badSigPack);
    expect(badSigRes.valid).toBe(false);
    expect(badSigRes.attestations.valid).toBe(false);

    // 2) Broken previous_attestation_hash between step 1 and step 2 (re-signed by server key)
    const brokenStep2 = await signTransferAttestation(
      {
        version: "gateward-attestation-v1",
        transfer_id: txId,
        payload_sha256_hex: "a".repeat(64),
        statement_text: STANDARD_ATTESTATION_STATEMENT,
        signer_label: "Signer Two",
        attested_at: now2,
        issued_at: now2,
        attestation_step: 2,
        required_attestation_count: 2,
        previous_attestation_hash: step1Hash,
      },
      TEST_ENV,
    );
    const brokenChainPack = await signCompliancePack(
      {
        ...signedPack.pack,
        attestations: [signedPack.pack.attestations[0]!, brokenStep2],
      },
      TEST_ENV,
    );
    const brokenChainRes = await verifyCompliancePack(brokenChainPack);
    expect(brokenChainRes.valid).toBe(false);
    expect(brokenChainRes.attestations.valid).toBe(false);
    expect(brokenChainRes.attestations.reason).toContain("previous_attestation_hash");

    // 3) Digest mismatch between step 1 and step 2
    const realStep1Hash = await computeAttestationEnvelopeHash(
      signedPack.pack.attestations[0]!,
    );
    const mismatchedDigestStep2 = await signTransferAttestation(
      {
        version: "gateward-attestation-v1",
        transfer_id: txId,
        payload_sha256_hex: "c".repeat(64),
        statement_text: STANDARD_ATTESTATION_STATEMENT,
        signer_label: "Signer Two",
        attested_at: now2,
        issued_at: now2,
        attestation_step: 2,
        required_attestation_count: 2,
        previous_attestation_hash: realStep1Hash,
      },
      TEST_ENV,
    );
    const mismatchPack = await signCompliancePack(
      {
        ...signedPack.pack,
        attestations: [signedPack.pack.attestations[0]!, mismatchedDigestStep2],
      },
      TEST_ENV,
    );
    const mismatchRes = await verifyCompliancePack(mismatchPack);
    expect(mismatchRes.valid).toBe(false);
    expect(mismatchRes.attestations.valid).toBe(false);
    expect(mismatchRes.attestations.reason).toContain("disagrees with step 1");
  });

  it("rejects missing intermediate attestation steps, unknown attestation key_id, and mismatched event_count/head_hash", async () => {
    const { signedPack, step1, step2, txId, payloadSha, now2 } =
      await buildSignedTestPack();

    // 1) Missing intermediate step (steps [1, 3]) when attestations_truncated is false
    const step2Hash = await computeAttestationEnvelopeHash(step2);
    const step3 = await signTransferAttestation(
      {
        version: "gateward-attestation-v1",
        transfer_id: txId,
        payload_sha256_hex: payloadSha,
        statement_text: STANDARD_ATTESTATION_STATEMENT,
        signer_label: "Signer Three",
        attested_at: now2,
        issued_at: now2,
        attestation_step: 3,
        required_attestation_count: 3,
        previous_attestation_hash: step2Hash,
      },
      TEST_ENV,
    );
    const gapPack = await signCompliancePack(
      {
        ...signedPack.pack,
        attestations: [step1, step3],
        attestations_truncated: false,
      },
      TEST_ENV,
    );
    const gapRes = await verifyCompliancePack(gapPack);
    expect(gapRes.valid).toBe(false);
    expect(gapRes.attestations.valid).toBe(false);
    expect(gapRes.attestations.reason).toContain("missing step");

    // 2) Unknown attestation key_id not present in pack.receipt_keys (no override key)
    const unknownKeyPack = await signCompliancePack(
      {
        ...signedPack.pack,
        receipt_keys: [],
      },
      TEST_ENV,
    );
    const unknownKeyRes = await verifyCompliancePack(unknownKeyPack);
    expect(unknownKeyRes.valid).toBe(false);
    expect(unknownKeyRes.attestations.valid).toBe(false);
    expect(unknownKeyRes.attestations.reason).toContain("receipt_keys");

    // 3) Mismatched event_count and head_hash on transfer and governance audit chains
    const badTxCountPack = await signCompliancePack(
      {
        ...signedPack.pack,
        transfer_audit_chain: {
          ...signedPack.pack.transfer_audit_chain,
          event_count: 99,
        },
      },
      TEST_ENV,
    );
    const badTxCountRes = await verifyCompliancePack(badTxCountPack);
    expect(badTxCountRes.valid).toBe(false);
    expect(badTxCountRes.transferAuditChain.reason).toContain("event_count");

    const badGovHeadPack = await signCompliancePack(
      {
        ...signedPack.pack,
        governance_audit_chain: {
          ...signedPack.pack.governance_audit_chain,
          head_hash: "f".repeat(64),
        },
      },
      TEST_ENV,
    );
    const badGovHeadRes = await verifyCompliancePack(badGovHeadPack);
    expect(badGovHeadRes.valid).toBe(false);
    expect(badGovHeadRes.governanceAuditChain.reason).toContain("head_hash");
  });
});
