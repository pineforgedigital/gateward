import {
  AUDIT_GENESIS_HASH,
  type AuditChainEntry,
  computeAuditEventHash,
} from "@/lib/audit/chain";
import {
  canonicalJsonStringify,
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceAuditEntry,
} from "@/lib/audit/governance";
import { decodeBase64Url } from "@/lib/crypto";
import {
  computeAttestationEnvelopeHash,
  computeReceiptKeyId,
  type SignedAttestationEnvelope,
  verifySignedReceipt,
} from "@/lib/receipts/verify";

export const COMPLIANCE_PACK_SCHEMA = "gateward-compliance-pack-v1";
export const MAX_COMPLIANCE_PACK_EVENTS = 2000;
export const MAX_COMPLIANCE_PACK_ATTESTATIONS = 500;

export interface CompliancePackReceiptKey {
  readonly key_id: string;
  readonly algorithm: "Ed25519";
  readonly public_key_raw: string;
  readonly public_key_spki: string;
}

export interface CompliancePackOrgPolicySnapshot {
  readonly require_pin: boolean;
  readonly require_split_key_email: boolean;
  readonly force_burn_after_view: boolean;
  readonly enforce_watermark_preview: boolean;
  readonly require_member_mfa?: boolean;
  readonly max_ttl_seconds: number | null;
  readonly allowed_recipient_domains: readonly string[];
  readonly updated_at: string | null;
}

export interface CompliancePackTransferAuditEvent {
  readonly seq: number;
  readonly id: string;
  readonly chain_user_id: string | null;
  readonly transfer_id: string | null;
  readonly actor_user_id: string | null;
  readonly event_type: string;
  readonly ip_hash_prefix: string;
  readonly prev_event_hash: string;
  readonly event_hash: string;
  readonly created_at: string;
}

export interface CompliancePackGovernanceAuditEvent {
  readonly seq: number;
  readonly id: string;
  readonly scope_type: "user" | "org";
  readonly scope_id: string;
  readonly actor_user_id: string | null;
  readonly event_type: string;
  readonly target_id: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ip_hash_prefix: string;
  readonly prev_event_hash: string;
  readonly event_hash: string;
  readonly created_at: string;
}

export interface CompliancePackChainSection<T> {
  readonly anchored_from_genesis: boolean;
  readonly truncated: boolean;
  readonly event_count: number;
  readonly head_hash: string | null;
  readonly events: readonly T[];
}

export interface CompliancePackPayload {
  readonly schema: typeof COMPLIANCE_PACK_SCHEMA;
  readonly exported_at: string;
  readonly scope_type: "user" | "org";
  readonly scope_id: string;
  readonly window_from: string | null;
  readonly window_to: string | null;
  readonly policy_snapshot: CompliancePackOrgPolicySnapshot | null;
  readonly receipt_keys: readonly CompliancePackReceiptKey[];
  readonly transfer_audit_chain: CompliancePackChainSection<CompliancePackTransferAuditEvent>;
  readonly governance_audit_chain: CompliancePackChainSection<CompliancePackGovernanceAuditEvent>;
  readonly attestations: readonly SignedAttestationEnvelope[];
  readonly attestations_truncated: boolean;
  readonly key_id: string;
}

export interface SignedCompliancePackEnvelope {
  readonly pack: CompliancePackPayload;
  readonly algorithm: "Ed25519";
  readonly key_id: string;
  readonly public_key: string;
  readonly signature: string;
}

export interface ComplianceSectionCheck {
  readonly valid: boolean;
  readonly reason: string | null;
}

export interface ComplianceChainCheck extends ComplianceSectionCheck {
  readonly checkedCount: number;
  readonly anchoredFromGenesis: boolean;
  readonly truncated: boolean;
  readonly headHash: string | null;
  readonly brokenAtSeq: number | null;
}

export interface ComplianceAttestationsCheck extends ComplianceSectionCheck {
  readonly checkedCount: number;
  readonly transferCount: number;
  readonly multiStepTransfers: number;
}

export interface CompliancePackVerificationResult {
  readonly valid: boolean;
  readonly reason: string | null;
  readonly keyId: string | null;
  readonly scopeType: "user" | "org" | null;
  readonly scopeId: string | null;
  readonly exportedAt: string | null;
  readonly packSignature: ComplianceSectionCheck;
  readonly transferAuditChain: ComplianceChainCheck;
  readonly governanceAuditChain: ComplianceChainCheck;
  readonly attestations: ComplianceAttestationsCheck;
}

const utf8Encoder = new TextEncoder();

export function buildCompliancePackSigningInput(
  pack: CompliancePackPayload,
): Uint8Array<ArrayBuffer> {
  return utf8Encoder.encode(
    `${COMPLIANCE_PACK_SCHEMA}\n${canonicalJsonStringify(pack)}`,
  );
}

async function verifyTransferAuditSection(
  section: CompliancePackChainSection<CompliancePackTransferAuditEvent> | undefined,
): Promise<ComplianceChainCheck> {
  if (!section || !Array.isArray(section.events)) {
    return {
      valid: false,
      reason: "Missing transfer_audit_chain.events array.",
      checkedCount: 0,
      anchoredFromGenesis: false,
      truncated: false,
      headHash: null,
      brokenAtSeq: null,
    };
  }

  const anchoredFromGenesis = Boolean(section.anchored_from_genesis);
  const truncated = Boolean(section.truncated);
  if (section.events.length === 0) {
    if (typeof section.event_count === "number" && section.event_count !== 0) {
      return {
        valid: false,
        reason: `Transfer chain claims ${section.event_count} events, but events array is empty.`,
        checkedCount: 0,
        anchoredFromGenesis,
        truncated,
        headHash: null,
        brokenAtSeq: null,
      };
    }
    if ((section.head_hash ?? null) !== null) {
      return {
        valid: false,
        reason: "Transfer chain declares a non-null head_hash with zero events.",
        checkedCount: 0,
        anchoredFromGenesis,
        truncated,
        headHash: null,
        brokenAtSeq: null,
      };
    }
    return {
      valid: true,
      reason: null,
      checkedCount: 0,
      anchoredFromGenesis,
      truncated,
      headHash: null,
      brokenAtSeq: null,
    };
  }

  const ordered = [...section.events].sort((a, b) => a.seq - b.seq);
  if (anchoredFromGenesis && ordered[0]!.prev_event_hash !== AUDIT_GENESIS_HASH) {
    return {
      valid: false,
      reason: `Transfer chain claims genesis anchor, but first event #${ordered[0]!.seq} does not reference GENESIS.`,
      checkedCount: 0,
      anchoredFromGenesis,
      truncated,
      headHash: null,
      brokenAtSeq: ordered[0]!.seq,
    };
  }

  let expectedPrev: string | null = anchoredFromGenesis
    ? AUDIT_GENESIS_HASH
    : ordered[0]!.prev_event_hash;
  let headHash: string | null = null;

  for (let i = 0; i < ordered.length; i++) {
    const raw = ordered[i]!;
    if (expectedPrev !== null && raw.prev_event_hash !== expectedPrev) {
      return {
        valid: false,
        reason: `Transfer chain continuity mismatch at seq #${raw.seq}.`,
        checkedCount: i,
        anchoredFromGenesis,
        truncated,
        headHash,
        brokenAtSeq: raw.seq,
      };
    }

    const entry: AuditChainEntry = {
      seq: raw.seq,
      id: raw.id,
      chainUserId: raw.chain_user_id,
      transferId: raw.transfer_id,
      actorUserId: raw.actor_user_id,
      eventType: raw.event_type,
      ipHashPrefix: raw.ip_hash_prefix,
      createdAt: raw.created_at,
      prevEventHash: raw.prev_event_hash,
      eventHash: raw.event_hash,
    };
    const expectedHash = await computeAuditEventHash(entry);
    if (entry.eventHash !== expectedHash) {
      return {
        valid: false,
        reason: `Transfer event digest mismatch at seq #${raw.seq}.`,
        checkedCount: i,
        anchoredFromGenesis,
        truncated,
        headHash,
        brokenAtSeq: raw.seq,
      };
    }

    expectedPrev = raw.event_hash;
    headHash = raw.event_hash;
  }

  if (
    typeof section.event_count === "number" &&
    section.event_count !== ordered.length
  ) {
    return {
      valid: false,
      reason: `Transfer chain event_count mismatch (declared ${section.event_count}, found ${ordered.length}).`,
      checkedCount: ordered.length,
      anchoredFromGenesis,
      truncated,
      headHash,
      brokenAtSeq: null,
    };
  }

  if ((section.head_hash ?? null) !== headHash) {
    return {
      valid: false,
      reason: "Transfer chain head_hash does not match the last verified event hash.",
      checkedCount: ordered.length,
      anchoredFromGenesis,
      truncated,
      headHash,
      brokenAtSeq: ordered[ordered.length - 1]?.seq ?? null,
    };
  }

  return {
    valid: true,
    reason: null,
    checkedCount: ordered.length,
    anchoredFromGenesis,
    truncated,
    headHash,
    brokenAtSeq: null,
  };
}

async function verifyGovernanceAuditSection(
  section:
    | CompliancePackChainSection<CompliancePackGovernanceAuditEvent>
    | undefined,
  expectedScopeType: "user" | "org",
  expectedScopeId: string,
): Promise<ComplianceChainCheck> {
  if (!section || !Array.isArray(section.events)) {
    return {
      valid: false,
      reason: "Missing governance_audit_chain.events array.",
      checkedCount: 0,
      anchoredFromGenesis: false,
      truncated: false,
      headHash: null,
      brokenAtSeq: null,
    };
  }

  const anchoredFromGenesis = Boolean(section.anchored_from_genesis);
  const truncated = Boolean(section.truncated);
  if (section.events.length === 0) {
    if (typeof section.event_count === "number" && section.event_count !== 0) {
      return {
        valid: false,
        reason: `Governance chain claims ${section.event_count} events, but events array is empty.`,
        checkedCount: 0,
        anchoredFromGenesis,
        truncated,
        headHash: null,
        brokenAtSeq: null,
      };
    }
    if ((section.head_hash ?? null) !== null) {
      return {
        valid: false,
        reason: "Governance chain declares a non-null head_hash with zero events.",
        checkedCount: 0,
        anchoredFromGenesis,
        truncated,
        headHash: null,
        brokenAtSeq: null,
      };
    }
    return {
      valid: true,
      reason: null,
      checkedCount: 0,
      anchoredFromGenesis,
      truncated,
      headHash: null,
      brokenAtSeq: null,
    };
  }

  const ordered = [...section.events].sort((a, b) => a.seq - b.seq);
  if (
    anchoredFromGenesis &&
    ordered[0]!.prev_event_hash !== GOVERNANCE_GENESIS_HASH
  ) {
    return {
      valid: false,
      reason: `Governance chain claims genesis anchor, but first event #${ordered[0]!.seq} does not reference GENESIS.`,
      checkedCount: 0,
      anchoredFromGenesis,
      truncated,
      headHash: null,
      brokenAtSeq: ordered[0]!.seq,
    };
  }

  let expectedPrev: string | null = anchoredFromGenesis
    ? GOVERNANCE_GENESIS_HASH
    : ordered[0]!.prev_event_hash;
  let headHash: string | null = null;

  for (let i = 0; i < ordered.length; i++) {
    const raw = ordered[i]!;
    if (
      raw.scope_type !== expectedScopeType ||
      raw.scope_id !== expectedScopeId
    ) {
      return {
        valid: false,
        reason: `Governance event seq #${raw.seq} belongs to unexpected scope (${raw.scope_type}:${raw.scope_id}).`,
        checkedCount: i,
        anchoredFromGenesis,
        truncated,
        headHash,
        brokenAtSeq: raw.seq,
      };
    }

    if (expectedPrev !== null && raw.prev_event_hash !== expectedPrev) {
      return {
        valid: false,
        reason: `Governance chain continuity mismatch at seq #${raw.seq}.`,
        checkedCount: i,
        anchoredFromGenesis,
        truncated,
        headHash,
        brokenAtSeq: raw.seq,
      };
    }

    const entry: GovernanceAuditEntry = {
      seq: raw.seq,
      id: raw.id,
      scopeType: raw.scope_type,
      scopeId: raw.scope_id,
      actorUserId: raw.actor_user_id,
      eventType: raw.event_type,
      targetId: raw.target_id,
      metadata: raw.metadata ?? {},
      ipHashPrefix: raw.ip_hash_prefix,
      createdAt: raw.created_at,
      prevEventHash: raw.prev_event_hash,
      eventHash: raw.event_hash,
    };
    const expectedHash = await computeGovernanceEventHash(entry);
    if (entry.eventHash !== expectedHash) {
      return {
        valid: false,
        reason: `Governance event digest mismatch at seq #${raw.seq}.`,
        checkedCount: i,
        anchoredFromGenesis,
        truncated,
        headHash,
        brokenAtSeq: raw.seq,
      };
    }

    expectedPrev = raw.event_hash;
    headHash = raw.event_hash;
  }

  if (
    typeof section.event_count === "number" &&
    section.event_count !== ordered.length
  ) {
    return {
      valid: false,
      reason: `Governance chain event_count mismatch (declared ${section.event_count}, found ${ordered.length}).`,
      checkedCount: ordered.length,
      anchoredFromGenesis,
      truncated,
      headHash,
      brokenAtSeq: null,
    };
  }

  if ((section.head_hash ?? null) !== headHash) {
    return {
      valid: false,
      reason: "Governance chain head_hash does not match the last verified event hash.",
      checkedCount: ordered.length,
      anchoredFromGenesis,
      truncated,
      headHash,
      brokenAtSeq: ordered[ordered.length - 1]?.seq ?? null,
    };
  }

  return {
    valid: true,
    reason: null,
    checkedCount: ordered.length,
    anchoredFromGenesis,
    truncated,
    headHash,
    brokenAtSeq: null,
  };
}

async function verifyPackAttestations(
  attestations: readonly SignedAttestationEnvelope[] | undefined,
  receiptKeys: readonly CompliancePackReceiptKey[],
  overridePublicKeyB64u?: string | null,
  attestationsTruncated = false,
  packSignatureValid = false,
): Promise<ComplianceAttestationsCheck> {
  if (!Array.isArray(attestations)) {
    return {
      valid: false,
      reason: "Missing attestations array in compliance pack.",
      checkedCount: 0,
      transferCount: 0,
      multiStepTransfers: 0,
    };
  }

  const keyById = new Map<string, string>();
  for (const key of receiptKeys) {
    if (key && typeof key.key_id === "string" && typeof key.public_key_raw === "string") {
      keyById.set(key.key_id, key.public_key_raw);
    }
  }

  const grouped = new Map<string, SignedAttestationEnvelope[]>();
  const trimmedOverrideKey = overridePublicKeyB64u?.trim() || null;
  for (let i = 0; i < attestations.length; i++) {
    const att = attestations[i]!;
    const includedKey =
      typeof att?.key_id === "string" ? keyById.get(att.key_id) : undefined;
    const pinnedKey =
      packSignatureValid && includedKey
        ? includedKey
        : (trimmedOverrideKey ?? includedKey);

    if (!pinnedKey) {
      return {
        valid: false,
        reason: `Attestation #${i + 1} references key_id '${String(att?.key_id ?? "unknown")}' which is missing from pack.receipt_keys.`,
        checkedCount: i,
        transferCount: grouped.size,
        multiStepTransfers: 0,
      };
    }

    const verified = await verifySignedReceipt(att, pinnedKey);
    if (!verified.valid || verified.receiptType !== "attestation") {
      return {
        valid: false,
        reason: `Attestation #${i + 1} failed Ed25519 verification: ${verified.reason ?? "invalid receipt"}`,
        checkedCount: i,
        transferCount: grouped.size,
        multiStepTransfers: 0,
      };
    }

    const list = grouped.get(att.receipt.transfer_id) ?? [];
    list.push(att);
    grouped.set(att.receipt.transfer_id, list);
  }

  let multiStepTransfers = 0;
  for (const [transferId, steps] of grouped.entries()) {
    steps.sort(
      (a, b) =>
        (a.receipt.attestation_step ?? 1) - (b.receipt.attestation_step ?? 1),
    );
    if (steps.length > 1 || (steps[0]?.receipt.required_attestation_count ?? 1) > 1) {
      multiStepTransfers += 1;
    }

    const expectedSha = steps[0]!.receipt.payload_sha256_hex;
    for (let idx = 0; idx < steps.length; idx++) {
      const current = steps[idx]!;
      const stepNum = current.receipt.attestation_step ?? 1;
      if (current.receipt.payload_sha256_hex !== expectedSha) {
        return {
          valid: false,
          reason: `Transfer ${transferId} attestation step ${stepNum} payload SHA-256 disagrees with step 1.`,
          checkedCount: attestations.length,
          transferCount: grouped.size,
          multiStepTransfers,
        };
      }

      if (idx === 0 && !attestationsTruncated) {
        if (stepNum !== 1) {
          return {
            valid: false,
            reason: `Transfer ${transferId} attestation chain starts at step ${stepNum} instead of step 1.`,
            checkedCount: attestations.length,
            transferCount: grouped.size,
            multiStepTransfers,
          };
        }
        if ((current.receipt.previous_attestation_hash ?? null) !== null) {
          return {
            valid: false,
            reason: `Transfer ${transferId} attestation step 1 must have a null previous_attestation_hash.`,
            checkedCount: attestations.length,
            transferCount: grouped.size,
            multiStepTransfers,
          };
        }
      }

      if (idx > 0) {
        const prev = steps[idx - 1]!;
        const prevStepNum = prev.receipt.attestation_step ?? 1;
        if (stepNum <= prevStepNum) {
          return {
            valid: false,
            reason: `Transfer ${transferId} contains duplicate or out-of-order attestation step ${stepNum}.`,
            checkedCount: attestations.length,
            transferCount: grouped.size,
            multiStepTransfers,
          };
        }
        if (!attestationsTruncated && stepNum !== prevStepNum + 1) {
          return {
            valid: false,
            reason: `Transfer ${transferId} attestation chain is missing step(s) between ${prevStepNum} and ${stepNum}.`,
            checkedCount: attestations.length,
            transferCount: grouped.size,
            multiStepTransfers,
          };
        }
        if (stepNum === prevStepNum + 1) {
          const expectedPrevHash = await computeAttestationEnvelopeHash(prev);
          if (current.receipt.previous_attestation_hash !== expectedPrevHash) {
            return {
              valid: false,
              reason: `Transfer ${transferId} attestation step ${stepNum} previous_attestation_hash does not match step ${prevStepNum}.`,
              checkedCount: attestations.length,
              transferCount: grouped.size,
              multiStepTransfers,
            };
          }
        }
      }
    }
  }

  return {
    valid: true,
    reason: null,
    checkedCount: attestations.length,
    transferCount: grouped.size,
    multiStepTransfers,
  };
}

/**
 * Verifies a Gateward Auditor Compliance Pack (`gateward-compliance-pack-v1`)
 * strictly offline using native Web Crypto Ed25519 + SHA-256.
 */
export async function verifyCompliancePack(
  envelope: unknown,
  overridePublicKeyB64u?: string | null,
): Promise<CompliancePackVerificationResult> {
  const emptyChain: ComplianceChainCheck = {
    valid: false,
    reason: "Not evaluated",
    checkedCount: 0,
    anchoredFromGenesis: false,
    truncated: false,
    headHash: null,
    brokenAtSeq: null,
  };
  const emptyAtt: ComplianceAttestationsCheck = {
    valid: false,
    reason: "Not evaluated",
    checkedCount: 0,
    transferCount: 0,
    multiStepTransfers: 0,
  };

  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) {
    return {
      valid: false,
      reason: "Compliance pack envelope must be a JSON object.",
      keyId: null,
      scopeType: null,
      scopeId: null,
      exportedAt: null,
      packSignature: { valid: false, reason: "Invalid envelope JSON." },
      transferAuditChain: emptyChain,
      governanceAuditChain: emptyChain,
      attestations: emptyAtt,
    };
  }

  const env = envelope as Partial<SignedCompliancePackEnvelope>;
  if (env.algorithm !== "Ed25519") {
    return {
      valid: false,
      reason: "Unsupported signature algorithm (expected Ed25519).",
      keyId: null,
      scopeType: null,
      scopeId: null,
      exportedAt: null,
      packSignature: { valid: false, reason: "Expected Ed25519 algorithm." },
      transferAuditChain: emptyChain,
      governanceAuditChain: emptyChain,
      attestations: emptyAtt,
    };
  }

  const pack = env.pack;
  if (!pack || typeof pack !== "object" || pack.schema !== COMPLIANCE_PACK_SCHEMA) {
    return {
      valid: false,
      reason: `Unsupported pack schema (expected ${COMPLIANCE_PACK_SCHEMA}).`,
      keyId: null,
      scopeType: null,
      scopeId: null,
      exportedAt: null,
      packSignature: { valid: false, reason: "Invalid compliance pack schema." },
      transferAuditChain: emptyChain,
      governanceAuditChain: emptyChain,
      attestations: emptyAtt,
    };
  }

  if (typeof env.key_id !== "string" || env.key_id !== pack.key_id) {
    return {
      valid: false,
      reason: "Envelope key_id does not match pack.key_id.",
      keyId: typeof env.key_id === "string" ? env.key_id : null,
      scopeType: pack.scope_type,
      scopeId: pack.scope_id,
      exportedAt: pack.exported_at,
      packSignature: { valid: false, reason: "Key ID mismatch between envelope and pack." },
      transferAuditChain: emptyChain,
      governanceAuditChain: emptyChain,
      attestations: emptyAtt,
    };
  }

  const receiptKeys = Array.isArray(pack.receipt_keys) ? pack.receipt_keys : [];
  const matchingIncludedKey = receiptKeys.find((k) => k?.key_id === env.key_id);
  const effectivePubB64u =
    overridePublicKeyB64u?.trim() ||
    matchingIncludedKey?.public_key_raw ||
    (typeof env.public_key === "string" ? env.public_key.trim() : "");

  let packSignatureCheck: ComplianceSectionCheck = {
    valid: false,
    reason: "Missing Ed25519 public key or signature.",
  };

  if (effectivePubB64u && typeof env.signature === "string" && env.signature.length > 0) {
    try {
      const pubBytes = decodeBase64Url(effectivePubB64u);
      const sigBytes = decodeBase64Url(env.signature);
      if (pubBytes.byteLength !== 32) {
        packSignatureCheck = { valid: false, reason: "Ed25519 public key must be 32 bytes." };
      } else if (sigBytes.byteLength !== 64) {
        packSignatureCheck = { valid: false, reason: "Ed25519 signature must be 64 bytes." };
      } else {
        const derivedId = await computeReceiptKeyId(pubBytes);
        if (derivedId !== env.key_id) {
          packSignatureCheck = {
            valid: false,
            reason: `Public key ID mismatch (expected ${env.key_id}, got ${derivedId}).`,
          };
        } else {
          const cryptoKey = await globalThis.crypto.subtle.importKey(
            "raw",
            pubBytes,
            { name: "Ed25519" },
            false,
            ["verify"],
          );
          const ok = await globalThis.crypto.subtle.verify(
            "Ed25519",
            cryptoKey,
            sigBytes,
            buildCompliancePackSigningInput(pack),
          );
          packSignatureCheck = ok
            ? { valid: true, reason: null }
            : { valid: false, reason: "Top-level Ed25519 pack signature verification failed." };
        }
      }
    } catch {
      packSignatureCheck = {
        valid: false,
        reason: "Invalid Base64URL key or Ed25519 signature format.",
      };
    }
  }

  const [transferCheck, govCheck, attestationsCheck] = await Promise.all([
    verifyTransferAuditSection(pack.transfer_audit_chain),
    verifyGovernanceAuditSection(
      pack.governance_audit_chain,
      pack.scope_type,
      pack.scope_id,
    ),
    verifyPackAttestations(
      pack.attestations,
      receiptKeys,
      overridePublicKeyB64u,
      Boolean(pack.attestations_truncated),
      packSignatureCheck.valid,
    ),
  ]);

  const allValid =
    packSignatureCheck.valid &&
    transferCheck.valid &&
    govCheck.valid &&
    attestationsCheck.valid;

  const firstFailureReason =
    packSignatureCheck.reason ??
    transferCheck.reason ??
    govCheck.reason ??
    attestationsCheck.reason ??
    null;

  return {
    valid: allValid,
    reason: allValid ? null : firstFailureReason,
    keyId: env.key_id,
    scopeType: pack.scope_type,
    scopeId: pack.scope_id,
    exportedAt: pack.exported_at,
    packSignature: packSignatureCheck,
    transferAuditChain: transferCheck,
    governanceAuditChain: govCheck,
    attestations: attestationsCheck,
  };
}
