import {
  AUDIT_GENESIS_HASH,
  type AuditChainEntry,
  computeAuditEventHash,
} from "@/lib/audit/chain";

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

/**
 * Parses an exported Gateward Audit Log JSON (`{ events: [...] }` from `/api/audit?export=json`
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

  let rawList: unknown;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (
    typeof parsed === "object" &&
    parsed !== null &&
    "events" in parsed &&
    Array.isArray((parsed as { events: unknown }).events)
  ) {
    rawList = (parsed as { events: unknown[] }).events;
  } else {
    return {
      ok: false,
      error:
        'Expected a JSON array of audit events or an exported `{ "events": [...] }` object.',
    };
  }

  try {
    const entries: AuditChainEntry[] = (rawList as unknown[]).map((item, idx) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        throw new Error(`Audit entry at index ${idx} is not an object.`);
      }
      const obj = item as Record<string, unknown>;
      const rawSeq = obj.seq;
      const seq =
        typeof rawSeq === "number" ? rawSeq : Number.parseInt(String(rawSeq), 10);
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
