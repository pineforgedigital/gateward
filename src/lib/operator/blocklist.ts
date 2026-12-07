import { isIP } from "node:net";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import { OperatorActionError } from "@/lib/operator/service";
import { hashIp } from "@/lib/security/ip-hash";

export const BLOCKLIST_CACHE_TTL_MS = 5_000;

export const BLOCKLIST_KINDS = ["ip_hash", "email_domain"] as const;
export type OperatorBlocklistKind = (typeof BLOCKLIST_KINDS)[number];

interface BlocklistCacheEntry {
  readonly ipHashes: ReadonlySet<string>;
  readonly emailDomains: ReadonlySet<string>;
  readonly expiresAtMs: number;
}

declare global {
  var __gatewardOperatorBlocklistCache: BlocklistCacheEntry | undefined;
}

export function normalizeEmailDomain(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function extractEmailDomain(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === trimmed.length - 1) {
    return null;
  }
  const domain = trimmed.slice(atIndex + 1).trim();
  return domain.length > 0 ? domain : null;
}

export function isValidIpLiteral(raw: string): boolean {
  return isIP(raw.trim()) !== 0;
}

export function invalidateBlocklistCache(): void {
  globalThis.__gatewardOperatorBlocklistCache = undefined;
}

async function getActiveBlocklistSets(): Promise<{
  readonly ipHashes: ReadonlySet<string>;
  readonly emailDomains: ReadonlySet<string>;
}> {
  const nowMs = Date.now();
  const cached = globalThis.__gatewardOperatorBlocklistCache;
  if (cached && cached.expiresAtMs > nowMs) {
    return cached;
  }

  if (!process.env.DATABASE_URL?.trim()) {
    return { ipHashes: new Set(), emailDomains: new Set() };
  }

  try {
    const res = await query<{ kind: string; value: string }>(
      `SELECT kind, value
       FROM operator_blocklist
       WHERE revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > NOW())`,
    );
    const ipHashes = new Set<string>();
    const emailDomains = new Set<string>();
    for (const row of res.rows) {
      if (row.kind === "ip_hash") {
        ipHashes.add(row.value);
      } else if (row.kind === "email_domain") {
        emailDomains.add(row.value.toLowerCase());
      }
    }

    const entry: BlocklistCacheEntry = {
      ipHashes,
      emailDomains,
      expiresAtMs: nowMs + BLOCKLIST_CACHE_TTL_MS,
    };
    globalThis.__gatewardOperatorBlocklistCache = entry;
    return entry;
  } catch {
    return { ipHashes: new Set(), emailDomains: new Set() };
  }
}

export async function isEmailDomainBlocked(email: string): Promise<boolean> {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  const { emailDomains } = await getActiveBlocklistSets();
  return emailDomains.has(domain);
}

export async function isIpHashBlocked(ipHash: string): Promise<boolean> {
  if (!ipHash) return false;
  const { ipHashes } = await getActiveBlocklistSets();
  return ipHashes.has(ipHash);
}

export interface OperatorBlocklistEntry {
  readonly id: string;
  readonly kind: OperatorBlocklistKind;
  readonly value_display: string;
  readonly reason: string;
  readonly expires_at: string | null;
  readonly created_at: string;
  readonly revoked_at: string | null;
  readonly created_by_email: string | null;
}

export interface OperatorBlocklistListResult {
  readonly entries: readonly OperatorBlocklistEntry[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export async function listOperatorBlocklist(params?: {
  includeRevoked?: boolean;
  kind?: "all" | OperatorBlocklistKind;
  limit?: number;
  offset?: number;
}): Promise<OperatorBlocklistListResult> {
  const includeRevoked = Boolean(params?.includeRevoked);
  const kind = params?.kind ?? "all";
  const limit = Math.min(100, Math.max(1, params?.limit ?? 50));
  const offset = Math.max(0, params?.offset ?? 0);

  const values: unknown[] = [];
  const clauses: string[] = [];

  if (!includeRevoked) {
    clauses.push(`b.revoked_at IS NULL`);
    clauses.push(`(b.expires_at IS NULL OR b.expires_at > NOW())`);
  }
  if (kind !== "all") {
    values.push(kind);
    clauses.push(`b.kind = $${values.length}`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  values.push(limit, offset);
  const limitIdx = values.length - 1;
  const offsetIdx = values.length;

  const res = await query<{
    id: string;
    kind: string;
    value_display: string;
    reason: string;
    expires_at: Date | null;
    created_at: Date;
    revoked_at: Date | null;
    created_by_email: string | null;
    total_count: number;
  }>(
    `SELECT
       b.id,
       b.kind,
       b.value_display,
       b.reason,
       b.expires_at,
       b.created_at,
       b.revoked_at,
       u.email AS created_by_email,
       COUNT(*) OVER()::int AS total_count
     FROM operator_blocklist b
     LEFT JOIN users u ON u.id = b.created_by_user_id
     ${whereSql}
     ORDER BY b.created_at DESC
     LIMIT $${limitIdx}
     OFFSET $${offsetIdx}`,
    values,
  );

  return {
    entries: res.rows.map((row) => ({
      id: row.id,
      kind: row.kind === "ip_hash" ? "ip_hash" : "email_domain",
      value_display: row.value_display,
      reason: row.reason,
      expires_at: row.expires_at ? row.expires_at.toISOString() : null,
      created_at: row.created_at.toISOString(),
      revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
      created_by_email: row.created_by_email,
    })),
    total: res.rows[0]?.total_count ?? 0,
    limit,
    offset,
  };
}

export type AddBlocklistInput =
  | {
      kind: "email_domain";
      domain: string;
      reason: string;
      expires_hours?: number | null;
    }
  | {
      kind: "ip_raw";
      ip: string;
      reason: string;
      expires_hours?: number | null;
    }
  | {
      kind: "abuse_report_ip";
      report_id: string;
      reason: string;
      expires_hours?: number | null;
    };

export async function addOperatorBlocklistEntry(params: {
  input: AddBlocklistInput;
  operatorUserId: string;
  ipHash: string;
}): Promise<OperatorBlocklistEntry> {
  const { input, operatorUserId, ipHash } = params;

  const entry = await withTransaction(async (client) => {
    let storageKind: OperatorBlocklistKind;
    let value: string;
    let valueDisplay: string;

    if (input.kind === "email_domain") {
      storageKind = "email_domain";
      value = normalizeEmailDomain(input.domain);
      valueDisplay = value;
      const operatorEmails = parseOperatorEmailAllowlist(
        process.env.OPERATOR_EMAILS,
      );
      for (const opEmail of operatorEmails) {
        if (opEmail.endsWith(`@${value}`)) {
          throw new OperatorActionError(
            403,
            "Email domains belonging to configured operator accounts cannot be blocklisted.",
          );
        }
      }
    } else if (input.kind === "ip_raw") {
      storageKind = "ip_hash";
      const trimmedIp = input.ip.trim();
      if (!isValidIpLiteral(trimmedIp)) {
        throw new OperatorActionError(400, "Enter a valid IPv4 or IPv6 address.");
      }
      value = hashIp(trimmedIp);
      valueDisplay = value.slice(0, 12);
    } else {
      storageKind = "ip_hash";
      const reportRes = await client.query<{ reporter_ip_hash: string }>(
        `SELECT reporter_ip_hash
         FROM abuse_reports
         WHERE id = $1
         LIMIT 1`,
        [input.report_id],
      );
      const reportRow = reportRes.rows[0];
      if (!reportRow) {
        throw new OperatorActionError(404, "Abuse report not found.");
      }
      value = reportRow.reporter_ip_hash;
      valueDisplay = value.slice(0, 12);
    }

    const expiresAt =
      input.expires_hours && input.expires_hours > 0
        ? new Date(Date.now() + input.expires_hours * 3_600_000).toISOString()
        : null;

    // Retire expired active row with the same (kind, value) so an operator can re-ban cleanly.
    await client.query(
      `UPDATE operator_blocklist
       SET revoked_at = NOW()
       WHERE kind = $1
         AND value = $2
         AND revoked_at IS NULL
         AND expires_at IS NOT NULL
         AND expires_at <= NOW()`,
      [storageKind, value],
    );

    const dupCheck = await client.query<{ id: string }>(
      `SELECT id
       FROM operator_blocklist
       WHERE kind = $1
         AND value = $2
         AND revoked_at IS NULL
       LIMIT 1`,
      [storageKind, value],
    );
    if (dupCheck.rows[0]) {
      throw new OperatorActionError(
        409,
        `An active blocklist entry already exists for ${valueDisplay}.`,
      );
    }

    const inserted = await client.query<{
      id: string;
      kind: string;
      value_display: string;
      reason: string;
      expires_at: Date | null;
      created_at: Date;
      revoked_at: Date | null;
    }>(
      `INSERT INTO operator_blocklist (
         kind,
         value,
         value_display,
         reason,
         expires_at,
         created_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5::timestamptz, $6)
       RETURNING id, kind, value_display, reason, expires_at, created_at, revoked_at`,
      [
        storageKind,
        value,
        valueDisplay,
        input.reason,
        expiresAt,
        operatorUserId,
      ],
    );
    const created = inserted.rows[0]!;

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: operatorUserId,
      actorUserId: operatorUserId,
      eventType: "operator.blocklist_added",
      targetId: created.id,
      metadata: {
        kind: storageKind,
        value_display: valueDisplay,
        source: input.kind,
        expires_at: expiresAt,
        reason: input.reason,
      },
      ipHash,
    });

    return created;
  });

  invalidateBlocklistCache();

  return {
    id: entry.id,
    kind: entry.kind === "ip_hash" ? "ip_hash" : "email_domain",
    value_display: entry.value_display,
    reason: entry.reason,
    expires_at: entry.expires_at ? entry.expires_at.toISOString() : null,
    created_at: entry.created_at.toISOString(),
    revoked_at: null,
    created_by_email: null,
  };
}

export async function revokeOperatorBlocklistEntry(params: {
  id: string;
  operatorUserId: string;
  ipHash: string;
}): Promise<{ readonly id: string; readonly kind: OperatorBlocklistKind; readonly value_display: string }> {
  const revoked = await withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      kind: string;
      value_display: string;
    }>(
      `UPDATE operator_blocklist
       SET revoked_at = NOW()
       WHERE id = $1
         AND revoked_at IS NULL
       RETURNING id, kind, value_display`,
      [params.id],
    );
    const row = res.rows[0];
    if (!row) {
      throw new OperatorActionError(
        404,
        "Active blocklist entry not found.",
      );
    }

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: params.operatorUserId,
      actorUserId: params.operatorUserId,
      eventType: "operator.blocklist_revoked",
      targetId: row.id,
      metadata: {
        kind: row.kind,
        value_display: row.value_display,
      },
      ipHash: params.ipHash,
    });

    return {
      id: row.id,
      kind: (row.kind === "ip_hash"
        ? "ip_hash"
        : "email_domain") as OperatorBlocklistKind,
      value_display: row.value_display,
    };
  });

  invalidateBlocklistCache();
  return revoked;
}
