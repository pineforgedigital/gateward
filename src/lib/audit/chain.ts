/**
 * Isomorphic SHA-256 audit hash-chain helpers shared between PostgreSQL writers
 * (Node `crypto.subtle`) and in-browser chain verification (`window.crypto.subtle`).
 */

export const AUDIT_GENESIS_HASH = "0".repeat(64);
export const AUDIT_CHAIN_VERSION = "gateward-audit-v1";

export type AuditEventType =
  | "created"
  | "revealed"
  | "downloaded"
  | "failed_pin"
  | "burned_manual"
  | "burned_auto"
  | "expired_purged"
  | "attested";

export interface AuditChainEntry {
  readonly seq: number;
  readonly id: string;
  readonly chainUserId: string | null;
  readonly transferId: string | null;
  readonly actorUserId: string | null;
  readonly eventType: string;
  readonly ipHashPrefix: string;
  readonly createdAt: string;
  readonly prevEventHash: string;
  readonly eventHash: string;
}

export interface AuditCanonicalInput {
  readonly seq: number;
  readonly id: string;
  readonly transferId: string | null;
  readonly actorUserId: string | null;
  readonly eventType: string;
  readonly ipHashPrefix: string;
  readonly createdAt: string | Date;
  readonly prevEventHash: string;
}

export interface AuditChainVerificationResult {
  readonly valid: boolean;
  readonly totalChecked: number;
  readonly ownChainChecked: number;
  readonly peerChecked: number;
  readonly headHash: string | null;
  readonly brokenAtSeq: number | null;
  readonly reason: string | null;
}

const utf8Encoder = new TextEncoder();

/**
 * Formats a timestamp identically to PostgreSQL `YYYY-MM-DD"T"HH24:MI:SS.MS"Z"` (UTC).
 */
export function normalizeAuditTimestampIso(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid audit timestamp: ${String(input)}`);
  }
  return date.toISOString();
}

/**
 * Builds the canonical pipe-delimited string committed into each audit row's SHA-256 digest.
 */
export function buildAuditCanonicalString(input: AuditCanonicalInput): string {
  return [
    AUDIT_CHAIN_VERSION,
    String(input.seq),
    input.id,
    input.transferId ?? "",
    input.actorUserId ?? "",
    input.eventType,
    input.ipHashPrefix.slice(0, 12),
    normalizeAuditTimestampIso(input.createdAt),
    input.prevEventHash,
  ].join("|");
}

function bytesToLowerHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Computes the lowercase SHA-256 hex digest of an audit event using native Web Crypto.
 */
export async function computeAuditEventHash(
  input: AuditCanonicalInput,
): Promise<string> {
  const canonical = buildAuditCanonicalString(input);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    utf8Encoder.encode(canonical),
  );
  return bytesToLowerHex(digest);
}

/**
 * Verifies the cryptographic integrity of audit entries sorted by `seq ASC`.
 * When `currentUserId` is supplied, events belonging to `chainUserId === currentUserId`
 * are verified sequentially from `GENESIS`, while peer-owned incoming contact-drop
 * events have their individual SHA-256 event hashes verified independently.
 */
export async function verifyAuditChain(
  entries: readonly AuditChainEntry[],
  currentUserId?: string,
): Promise<AuditChainVerificationResult> {
  if (entries.length === 0) {
    return {
      valid: true,
      totalChecked: 0,
      ownChainChecked: 0,
      peerChecked: 0,
      headHash: null,
      brokenAtSeq: null,
      reason: null,
    };
  }

  const ordered = [...entries].sort((a, b) => a.seq - b.seq);
  let expectedPrev = AUDIT_GENESIS_HASH;
  let ownChainChecked = 0;
  let peerChecked = 0;
  let headHash: string | null = null;

  for (const entry of ordered) {
    const isOwnChain =
      currentUserId === undefined || entry.chainUserId === currentUserId;

    if (isOwnChain) {
      if (entry.prevEventHash !== expectedPrev) {
        return {
          valid: false,
          totalChecked: ordered.length,
          ownChainChecked,
          peerChecked,
          headHash,
          brokenAtSeq: entry.seq,
          reason: `Chain link mismatch at seq #${entry.seq}: prev_event_hash does not match prior event.`,
        };
      }
    }

    const expectedHash = await computeAuditEventHash(entry);
    if (entry.eventHash !== expectedHash) {
      return {
        valid: false,
        totalChecked: ordered.length,
        ownChainChecked,
        peerChecked,
        headHash,
        brokenAtSeq: entry.seq,
        reason: `Digest mismatch at seq #${entry.seq}: event fields do not match stored SHA-256 hash.`,
      };
    }

    if (isOwnChain) {
      expectedPrev = entry.eventHash;
      headHash = entry.eventHash;
      ownChainChecked += 1;
    } else {
      peerChecked += 1;
    }
  }

  return {
    valid: true,
    totalChecked: ordered.length,
    ownChainChecked,
    peerChecked,
    headHash,
    brokenAtSeq: null,
    reason: null,
  };
}
