import {
  AUDIT_GENESIS_HASH,
  type AuditChainEntry,
  computeAuditEventHash,
} from "@/lib/audit/chain";
import {
  computeGovernanceEventHash,
  GOVERNANCE_GENESIS_HASH,
  type GovernanceAuditEntry,
  type GovernanceScopeType,
} from "@/lib/audit/governance";
import { encodeBase64Url } from "@/lib/crypto";
import {
  buildCompliancePackSigningInput,
  COMPLIANCE_PACK_SCHEMA,
  type CompliancePackPayload,
} from "@/lib/receipts/compliance-pack";
import {
  buildReceiptSigningInput,
  computeReceiptKeyId,
  RECEIPT_VERSION,
  type TransferShreddingReceipt,
} from "@/lib/receipts/verify";

export const VERIFY_LAB_MAX_BYTES = 1024 * 1024; // 1 MiB inspector cap

/**
 * Formats raw bytes as spaced lowercase hex, truncated cleanly with a byte count note.
 */
export function bytesToHex(bytes: Uint8Array, maxBytes = 48): string {
  const slice = bytes.subarray(0, maxBytes);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ");
  if (bytes.byteLength > maxBytes) {
    return `${hex} … (+${bytes.byteLength - maxBytes} bytes)`;
  }
  return hex;
}

/**
 * Non-destructively clones `bytes` and flips the least-significant bit at `index`.
 */
export function flipByteAt(
  bytes: Uint8Array,
  index: number,
): Uint8Array<ArrayBuffer> {
  if (bytes.byteLength === 0) {
    throw new Error("Cannot tamper with an empty byte array.");
  }
  const safeIndex = Math.max(0, Math.min(index, bytes.byteLength - 1));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  copy[safeIndex] = (copy[safeIndex] ?? 0) ^ 0x01;
  return copy;
}

function readOptionalString(
  obj: Record<string, unknown>,
  snakeKey: string,
  camelKey: string,
): string | null {
  const val = obj[snakeKey] ?? obj[camelKey];
  if (val === undefined || val === null || val === "") {
    return null;
  }
  return typeof val === "string" ? val : String(val);
}

function readRequiredString(
  obj: Record<string, unknown>,
  snakeKey: string,
  camelKey: string,
): string {
  const val = obj[snakeKey] ?? obj[camelKey];
  if (typeof val !== "string" || val.length === 0) {
    throw new Error(`Missing required string field "${snakeKey}".`);
  }
  return val;
}

function extractEventArray(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "events" in parsed &&
    Array.isArray((parsed as { events: unknown }).events)
  ) {
    return (parsed as { events: unknown[] }).events;
  }
  return null;
}

/**
 * Parses an exported Gateward Transfer Audit Log JSON (`{ events: [...] }` from `/api/audit?export=json`
 * or a raw JSON array of events) into typed `AuditChainEntry[]` ready for `verifyAuditChain()`.
 */
export function parseAuditExportJson(
  rawJson: string,
):
  | { ok: true; entries: AuditChainEntry[] }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "Input is not valid JSON." };
  }

  const rawList = extractEventArray(parsed);
  if (!rawList) {
    return {
      ok: false,
      error:
        'Expected a JSON array of audit events or an exported `{ "events": [...] }` object.',
    };
  }

  try {
    const entries: AuditChainEntry[] = rawList.map((item, idx) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        throw new Error(`Audit entry at index ${idx} is not an object.`);
      }
      const obj = item as Record<string, unknown>;
      const rawSeq = obj.seq;
      const seq =
        typeof rawSeq === "number"
          ? rawSeq
          : typeof rawSeq === "string" && /^\d+$/.test(rawSeq)
            ? Number.parseInt(rawSeq, 10)
            : Number.NaN;
      if (!Number.isSafeInteger(seq) || seq < 1) {
        throw new Error(`Invalid seq at index ${idx}.`);
      }

      return {
        seq,
        id: readRequiredString(obj, "id", "id"),
        chainUserId: readOptionalString(obj, "chain_user_id", "chainUserId"),
        transferId: readOptionalString(obj, "transfer_id", "transferId"),
        actorUserId: readOptionalString(obj, "actor_user_id", "actorUserId"),
        eventType: readRequiredString(obj, "event_type", "eventType"),
        ipHashPrefix: readRequiredString(obj, "ip_hash_prefix", "ipHashPrefix"),
        createdAt: readRequiredString(obj, "created_at", "createdAt"),
        prevEventHash: readRequiredString(obj, "prev_event_hash", "prevEventHash"),
        eventHash: readRequiredString(obj, "event_hash", "eventHash"),
      };
    });

    return { ok: true, entries };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to parse audit events.",
    };
  }
}

/**
 * Parses an exported Gateward Governance Audit JSON (`{ scope, scope_id, events: [...] }`
 * from `/api/audit/governance?export=json`) into `GovernanceAuditEntry[]`.
 */
export function parseGovernanceAuditExportJson(
  rawJson: string,
):
  | { ok: true; entries: GovernanceAuditEntry[] }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "Input is not valid JSON." };
  }

  const rawList = extractEventArray(parsed);
  if (!rawList) {
    return {
      ok: false,
      error:
        'Expected a JSON array of governance events or `{ "events": [...] }`.',
    };
  }

  try {
    const entries: GovernanceAuditEntry[] = rawList.map((item, idx) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        throw new Error(`Governance entry at index ${idx} is not an object.`);
      }
      const obj = item as Record<string, unknown>;
      const rawSeq = obj.seq;
      const seq =
        typeof rawSeq === "number"
          ? rawSeq
          : typeof rawSeq === "string" && /^\d+$/.test(rawSeq)
            ? Number.parseInt(rawSeq, 10)
            : Number.NaN;
      if (!Number.isSafeInteger(seq) || seq < 1) {
        throw new Error(`Invalid seq at index ${idx}.`);
      }

      const rawScopeType = readRequiredString(obj, "scope_type", "scopeType");
      if (rawScopeType !== "user" && rawScopeType !== "org") {
        throw new Error(
          `Invalid scope_type '${rawScopeType}' at index ${idx}.`,
        );
      }

      const rawMetadata = obj.metadata ?? obj.metadata_json ?? {};
      const metadata =
        typeof rawMetadata === "object" &&
        rawMetadata !== null &&
        !Array.isArray(rawMetadata)
          ? (rawMetadata as Record<string, unknown>)
          : {};

      return {
        seq,
        id: readRequiredString(obj, "id", "id"),
        scopeType: rawScopeType as GovernanceScopeType,
        scopeId: readRequiredString(obj, "scope_id", "scopeId"),
        actorUserId: readOptionalString(obj, "actor_user_id", "actorUserId"),
        eventType: readRequiredString(obj, "event_type", "eventType"),
        targetId: readOptionalString(obj, "target_id", "targetId"),
        metadata,
        ipHashPrefix: readRequiredString(obj, "ip_hash_prefix", "ipHashPrefix"),
        createdAt: readRequiredString(obj, "created_at", "createdAt"),
        prevEventHash: readRequiredString(obj, "prev_event_hash", "prevEventHash"),
        eventHash: readRequiredString(obj, "event_hash", "eventHash"),
      };
    });

    return { ok: true, entries };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to parse governance audit events.",
    };
  }
}

/**
 * Auto-detects whether an audit JSON export is a Transfer chain (`gateward-audit-v1`)
 * or a Governance chain (`gateward-gov-audit-v1`).
 */
export function detectAuditExportKind(
  rawJson: string,
): "governance" | "transfer" {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const events = extractEventArray(parsed);
    const first = events?.[0];
    if (
      typeof first === "object" &&
      first !== null &&
      ("scope_type" in first || "scopeType" in first)
    ) {
      return "governance";
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "scope" in parsed &&
      "scope_id" in parsed
    ) {
      return "governance";
    }
  } catch {
    // Fall back to transfer parser validation errors
  }
  return "transfer";
}

/**
 * Generates a realistic 4-event Gateward SHA-256 audit log JSON export.
 * When `tampered` is true, alters `event_type` on `seq = 3` after hashing so
 * offline verification highlights `brokenAtSeq === 3`.
 */
export async function buildSampleAuditChain(tampered: boolean): Promise<string> {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const transferId = "550e8400-e29b-41d4-a716-446655440000";
  const specs = [
    {
      seq: 1,
      id: "10000000-0000-4000-8000-000000000001",
      actorUserId: userId,
      eventType: "created",
      ipHashPrefix: "9f86d081884c",
      createdAt: "2026-11-23T18:00:00.100Z",
    },
    {
      seq: 2,
      id: "10000000-0000-4000-8000-000000000002",
      actorUserId: null,
      eventType: "revealed",
      ipHashPrefix: "4e07408562be",
      createdAt: "2026-11-23T18:04:12.250Z",
    },
    {
      seq: 3,
      id: "10000000-0000-4000-8000-000000000003",
      actorUserId: null,
      eventType: "downloaded",
      ipHashPrefix: "4e07408562be",
      createdAt: "2026-11-23T18:04:14.800Z",
    },
    {
      seq: 4,
      id: "10000000-0000-4000-8000-000000000004",
      actorUserId: userId,
      eventType: "burned_manual",
      ipHashPrefix: "9f86d081884c",
      createdAt: "2026-11-23T18:05:00.000Z",
    },
  ] as const;

  let prevEventHash = AUDIT_GENESIS_HASH;
  const events: Record<string, unknown>[] = [];

  for (const spec of specs) {
    const eventHash = await computeAuditEventHash({
      seq: spec.seq,
      id: spec.id,
      transferId,
      actorUserId: spec.actorUserId,
      eventType: spec.eventType,
      ipHashPrefix: spec.ipHashPrefix,
      createdAt: spec.createdAt,
      prevEventHash,
    });

    events.push({
      seq: spec.seq,
      id: spec.id,
      chain_user_id: userId,
      transfer_id: transferId,
      actor_user_id: spec.actorUserId,
      event_type: tampered && spec.seq === 3 ? "burned_auto" : spec.eventType,
      ip_hash_prefix: spec.ipHashPrefix,
      created_at: spec.createdAt,
      prev_event_hash: prevEventHash,
      event_hash: eventHash,
    });

    prevEventHash = eventHash;
  }

  return JSON.stringify({ events }, null, 2);
}

/**
 * Generates a realistic 4-event Gateward Governance SHA-256 audit log JSON export.
 * When `tampered` is true, alters `event_type` on `seq = 3` after hashing so
 * offline verification highlights `brokenAtSeq === 3`.
 */
export async function buildSampleGovernanceChain(
  tampered: boolean,
): Promise<string> {
  const orgId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const actorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const specs = [
    {
      seq: 1,
      id: "20000000-0000-4000-8000-000000000001",
      eventType: "policy.updated",
      targetId: orgId,
      metadata: { require_pin: true, max_ttl_seconds: 86400 },
      ipHashPrefix: "9f86d081884c",
      createdAt: "2026-11-24T12:00:00.000Z",
    },
    {
      seq: 2,
      id: "20000000-0000-4000-8000-000000000002",
      eventType: "domain.verified",
      targetId: "portal.acme.example",
      metadata: { tls: "verified" },
      ipHashPrefix: "9f86d081884c",
      createdAt: "2026-11-24T12:05:00.000Z",
    },
    {
      seq: 3,
      id: "20000000-0000-4000-8000-000000000003",
      eventType: "quorum.approved",
      targetId: "550e8400-e29b-41d4-a716-446655440000",
      metadata: { approvals: 2, threshold: 2 },
      ipHashPrefix: "4e07408562be",
      createdAt: "2026-11-24T12:10:00.000Z",
    },
    {
      seq: 4,
      id: "20000000-0000-4000-8000-000000000004",
      eventType: "room.burned",
      targetId: "770e8400-e29b-41d4-a716-446655440000",
      metadata: { reason: "manual_burn" },
      ipHashPrefix: "9f86d081884c",
      createdAt: "2026-11-24T12:15:00.000Z",
    },
  ] as const;

  let prevEventHash = GOVERNANCE_GENESIS_HASH;
  const events: Record<string, unknown>[] = [];

  for (const spec of specs) {
    const eventHash = await computeGovernanceEventHash({
      seq: spec.seq,
      id: spec.id,
      scopeType: "org",
      scopeId: orgId,
      actorUserId: actorId,
      eventType: spec.eventType,
      targetId: spec.targetId,
      metadata: spec.metadata,
      ipHashPrefix: spec.ipHashPrefix,
      createdAt: spec.createdAt,
      prevEventHash,
    });

    events.push({
      seq: spec.seq,
      id: spec.id,
      scope_type: "org",
      scope_id: orgId,
      actor_user_id: actorId,
      event_type: tampered && spec.seq === 3 ? "member.revoked" : spec.eventType,
      target_id: spec.targetId,
      metadata: spec.metadata,
      ip_hash_prefix: spec.ipHashPrefix,
      created_at: spec.createdAt,
      prev_event_hash: prevEventHash,
      event_hash: eventHash,
    });

    prevEventHash = eventHash;
  }

  return JSON.stringify({ scope: "org", scope_id: orgId, events }, null, 2);
}

interface EphemeralEd25519Key {
  readonly keyId: string;
  readonly publicKeyRawB64u: string;
  readonly publicKeySpkiB64u: string;
  readonly privateKey: CryptoKey;
}

async function createEphemeralEd25519DemoKey(): Promise<EphemeralEd25519Key> {
  const keyPair = (await globalThis.crypto.subtle.generateKey(
    "Ed25519",
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const rawPub = new Uint8Array(
    await globalThis.crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const spkiPub = new Uint8Array(
    await globalThis.crypto.subtle.exportKey("spki", keyPair.publicKey),
  );
  const keyId = await computeReceiptKeyId(rawPub);
  return {
    keyId,
    publicKeyRawB64u: encodeBase64Url(rawPub),
    publicKeySpkiB64u: encodeBase64Url(spkiPub),
    privateKey: keyPair.privateKey,
  };
}

async function signBytesWithEd25519(
  privateKey: CryptoKey,
  payload: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const sigBuf = await globalThis.crypto.subtle.sign(
    "Ed25519",
    privateKey,
    payload,
  );
  return encodeBase64Url(new Uint8Array(sigBuf));
}

/**
 * Generates an ephemeral locally-signed Ed25519 shredding receipt JSON sample
 * strictly inside Web Crypto for offline verification demos.
 */
export async function buildSampleSignedReceipt(
  tampered: boolean,
): Promise<string> {
  const key = await createEphemeralEd25519DemoKey();
  const sampleChain = JSON.parse(await buildSampleAuditChain(false)) as {
    events: Array<{ event_hash: string }>;
  };

  const receipt: TransferShreddingReceipt = {
    version: RECEIPT_VERSION,
    transfer_id: "550e8400-e29b-41d4-a716-446655440000",
    direction: "outbound_link",
    status: "burned",
    created_at: "2026-11-23T18:00:00.100Z",
    revealed_at: "2026-11-23T18:04:12.250Z",
    burned_at: "2026-11-23T18:05:00.000Z",
    storage_purged_at: "2026-11-23T18:05:00.240Z",
    chunk_count: 1,
    envelopes_purged: true,
    audit_event_hashes: sampleChain.events.map((ev) => ev.event_hash),
    issued_at: "2026-11-23T18:05:00.300Z",
    key_id: key.keyId,
  };

  const signature = await signBytesWithEd25519(
    key.privateKey,
    buildReceiptSigningInput(receipt),
  );

  const outputReceipt = tampered ? { ...receipt, chunk_count: 99 } : receipt;

  return JSON.stringify(
    {
      receipt: outputReceipt,
      algorithm: "Ed25519",
      key_id: key.keyId,
      public_key: key.publicKeyRawB64u,
      signature,
    },
    null,
    2,
  );
}

/**
 * Generates an ephemeral locally-signed Auditor Compliance Pack JSON sample
 * combining signed Ed25519 pack envelope + valid SHA-256 transfer & governance chains.
 */
export async function buildSampleCompliancePack(
  tampered: boolean,
): Promise<string> {
  const key = await createEphemeralEd25519DemoKey();
  const orgId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  const transferParsed = JSON.parse(await buildSampleAuditChain(false)) as {
    events: CompliancePackPayload["transfer_audit_chain"]["events"];
  };
  const govParsed = JSON.parse(await buildSampleGovernanceChain(false)) as {
    events: CompliancePackPayload["governance_audit_chain"]["events"];
  };

  const transferEvents = transferParsed.events;
  const govEvents = govParsed.events;

  const pack: CompliancePackPayload = {
    schema: COMPLIANCE_PACK_SCHEMA,
    exported_at: "2026-11-24T12:20:00.000Z",
    scope_type: "org",
    scope_id: orgId,
    window_from: null,
    window_to: null,
    policy_snapshot: {
      require_pin: true,
      require_split_key_email: true,
      force_burn_after_view: false,
      enforce_watermark_preview: true,
      max_ttl_seconds: 604800,
      allowed_recipient_domains: [],
      updated_at: "2026-11-24T12:00:00.000Z",
    },
    receipt_keys: [
      {
        key_id: key.keyId,
        algorithm: "Ed25519",
        public_key_raw: key.publicKeyRawB64u,
        public_key_spki: key.publicKeySpkiB64u,
      },
    ],
    transfer_audit_chain: {
      anchored_from_genesis: true,
      truncated: false,
      event_count: transferEvents.length,
      head_hash: transferEvents[transferEvents.length - 1]?.event_hash ?? null,
      events: transferEvents,
    },
    governance_audit_chain: {
      anchored_from_genesis: true,
      truncated: false,
      event_count: govEvents.length,
      head_hash: govEvents[govEvents.length - 1]?.event_hash ?? null,
      events: govEvents,
    },
    attestations: [],
    attestations_truncated: false,
    key_id: key.keyId,
  };

  const signature = await signBytesWithEd25519(
    key.privateKey,
    buildCompliancePackSigningInput(pack),
  );

  const outputPack = tampered
    ? { ...pack, scope_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }
    : pack;

  return JSON.stringify(
    {
      pack: outputPack,
      algorithm: "Ed25519",
      key_id: key.keyId,
      public_key: key.publicKeyRawB64u,
      signature,
    },
    null,
    2,
  );
}
