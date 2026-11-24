import { readFile } from "node:fs/promises";
import { type AuditChainEntry, verifyAuditChain } from "@/lib/audit/chain";
import type { ParsedAuditVerifyCommand } from "@/cli/args";

function asNullableString(val: unknown): string | null {
  return typeof val === "string" && val.length > 0 ? val : null;
}

function normalizeAuditEntry(raw: unknown): AuditChainEntry {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Audit entry must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  const seq = Number(obj.seq);
  const id = typeof obj.id === "string" ? obj.id : "";
  const eventType =
    typeof obj.eventType === "string"
      ? obj.eventType
      : typeof obj.event_type === "string"
        ? obj.event_type
        : "";
  const ipHashPrefix =
    typeof obj.ipHashPrefix === "string"
      ? obj.ipHashPrefix
      : typeof obj.ip_hash_prefix === "string"
        ? obj.ip_hash_prefix
        : "";
  const createdAt =
    typeof obj.createdAt === "string"
      ? obj.createdAt
      : typeof obj.created_at === "string"
        ? obj.created_at
        : "";
  const prevEventHash =
    typeof obj.prevEventHash === "string"
      ? obj.prevEventHash
      : typeof obj.prev_event_hash === "string"
        ? obj.prev_event_hash
        : "";
  const eventHash =
    typeof obj.eventHash === "string"
      ? obj.eventHash
      : typeof obj.event_hash === "string"
        ? obj.event_hash
        : "";

  if (!Number.isInteger(seq) || !id || !eventType || !createdAt || !prevEventHash || !eventHash) {
    throw new Error("Audit entry is missing required chain fields.");
  }

  return {
    seq,
    id,
    chainUserId:
      asNullableString(obj.chainUserId) ?? asNullableString(obj.chain_user_id),
    transferId:
      asNullableString(obj.transferId) ?? asNullableString(obj.transfer_id),
    actorUserId:
      asNullableString(obj.actorUserId) ?? asNullableString(obj.actor_user_id),
    eventType,
    ipHashPrefix,
    createdAt,
    prevEventHash,
    eventHash,
  };
}

/**
 * Verifies an exported Gateward JSON audit log offline using SHA-256 chain recomputation.
 */
export async function executeAuditVerifyCommand(
  cmd: ParsedAuditVerifyCommand,
): Promise<number> {
  const rawText = await readFile(cmd.filePath, "utf8");
  const parsedJson = JSON.parse(rawText) as unknown;
  const rawList = Array.isArray(parsedJson)
    ? parsedJson
    : typeof parsedJson === "object" &&
        parsedJson !== null &&
        Array.isArray((parsedJson as { events?: unknown }).events)
      ? (parsedJson as { events: unknown[] }).events
      : null;

  if (!rawList) {
    throw new Error(
      "Audit JSON file must be an array or an object with an 'events' array.",
    );
  }

  const entries = rawList.map(normalizeAuditEntry);
  const firstOwnUser = entries.find((e) => e.chainUserId !== null)?.chainUserId ?? undefined;
  const result = await verifyAuditChain(entries, firstOwnUser);

  if (cmd.json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else if (result.valid) {
    process.stdout.write(
      `VALID audit chain: checked ${result.totalChecked} event(s) (${result.ownChainChecked} chained, ${result.peerChecked} peer), head=${result.headHash ?? "none"}\n`,
    );
  } else {
    process.stderr.write(
      `INVALID audit chain at seq #${result.brokenAtSeq ?? "?"}: ${result.reason ?? "Hash verification failed."}\n`,
    );
  }

  return result.valid ? 0 : 1;
}
