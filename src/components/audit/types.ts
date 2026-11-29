import type { AuditChainEntry } from "@/lib/audit/chain";
import type { GovernanceAuditEntry } from "@/lib/audit/governance";

export interface SerializedAuditEvent {
  seq: number;
  id: string;
  chain_user_id: string | null;
  is_own_chain: boolean;
  transfer_id: string | null;
  actor_user_id: string | null;
  event_type: string;
  ip_hash_prefix: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: string;
}

export interface AuditOrgOption {
  id: string;
  name: string;
}

export interface ReceiptResourceItem {
  kind: "transfer" | "room" | "attestation";
  id: string;
  subtitle: string;
  createdAt: string;
}

export interface SerializedGovernanceEvent {
  seq: number;
  id: string;
  scope_type: "user" | "org";
  scope_id: string;
  actor_user_id: string | null;
  event_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  ip_hash_prefix: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: string;
}

export const EVENT_TYPE_OPTIONS = [
  "all",
  "created",
  "revealed",
  "downloaded",
  "attested",
  "failed_pin",
  "burned_manual",
  "burned_auto",
  "expired_purged",
] as const;

export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function toChainEntry(ev: SerializedAuditEvent): AuditChainEntry {
  return {
    seq: ev.seq,
    id: ev.id,
    chainUserId: ev.chain_user_id,
    transferId: ev.transfer_id,
    actorUserId: ev.actor_user_id,
    eventType: ev.event_type,
    ipHashPrefix: ev.ip_hash_prefix,
    createdAt: ev.created_at,
    prevEventHash: ev.prev_event_hash,
    eventHash: ev.event_hash,
  };
}

export function toGovChainEntry(
  ev: SerializedGovernanceEvent,
): GovernanceAuditEntry {
  return {
    seq: ev.seq,
    id: ev.id,
    scopeType: ev.scope_type,
    scopeId: ev.scope_id,
    actorUserId: ev.actor_user_id,
    eventType: ev.event_type,
    targetId: ev.target_id,
    metadata: ev.metadata,
    ipHashPrefix: ev.ip_hash_prefix,
    createdAt: ev.created_at,
    prevEventHash: ev.prev_event_hash,
    eventHash: ev.event_hash,
  };
}

export function triggerBlobDownload(
  filename: string,
  content: string,
  mimeType: string,
) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
