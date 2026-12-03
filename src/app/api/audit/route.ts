import { z } from "zod";
import {
  assertApiKeyOrgAccess,
  resolveAuthContext,
} from "@/lib/auth/context";
import { query } from "@/lib/db";
import {
  checkAuditExportEntitlement,
  planUpgradeRequiredResponse,
} from "@/lib/entitlements/enforce";
import { neutralizeCsvCell } from "@/lib/operator/audit-tools";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const DEFAULT_VERIFY_PAGE_LIMIT = 1000;
const MAX_VERIFY_PAGE_LIMIT = 2000;

const auditQuerySchema = z.object({
  transfer_id: z.string().uuid().optional(),
  event_type: z
    .enum([
      "created",
      "revealed",
      "downloaded",
      "failed_pin",
      "burned_manual",
      "burned_auto",
      "expired_purged",
      "attested",
    ])
    .optional(),
  from: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid 'from' timestamp.")
    .optional(),
  to: z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid 'to' timestamp.")
    .optional(),
  scope: z.enum(["all", "mine"]).default("all"),
  verify: z.enum(["1"]).optional(),
  after_seq: z
    .string()
    .trim()
    .regex(/^\d+$/, "Invalid 'after_seq' cursor.")
    .refine((val) => {
      const n = Number(val);
      return Number.isSafeInteger(n) && n >= 0;
    }, "Invalid 'after_seq' cursor.")
    .optional(),
  limit: z
    .string()
    .trim()
    .regex(/^\d+$/, "Invalid 'limit' parameter.")
    .transform((val) => Number.parseInt(val, 10))
    .refine(
      (n) => Number.isSafeInteger(n) && n >= 1 && n <= MAX_VERIFY_PAGE_LIMIT,
      `Limit must be between 1 and ${MAX_VERIFY_PAGE_LIMIT}.`,
    )
    .optional(),
  export: z.enum(["json", "csv"]).optional(),
});

interface AuditRow {
  seq: string;
  id: string;
  chain_user_id: string | null;
  transfer_id: string | null;
  actor_user_id: string | null;
  event_type: string;
  ip_hash: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: Date;
}

function serializeAuditRow(row: AuditRow, currentUserId: string) {
  return {
    seq: Number.parseInt(row.seq, 10),
    id: row.id,
    chain_user_id: row.chain_user_id,
    is_own_chain: row.chain_user_id === currentUserId,
    transfer_id: row.transfer_id,
    actor_user_id: row.actor_user_id,
    event_type: row.event_type,
    ip_hash_prefix: row.ip_hash.slice(0, 12),
    prev_event_hash: row.prev_event_hash,
    event_hash: row.event_hash,
    created_at: row.created_at.toISOString(),
  };
}

export async function GET(request: Request): Promise<Response> {
  const authResult = await resolveAuthContext(request, "audit:read");
  if (!authResult.ok) {
    return authResult.response;
  }
  const session = authResult.auth;

  const url = new URL(request.url);
  const limited = await enforceUserRateLimit(
    session.user.id,
    url.searchParams.get("verify") === "1"
      ? RATE_LIMITS.auditVerify
      : RATE_LIMITS.auditRead,
  );
  if (limited) return limited;

  const rawParams = {
    transfer_id: url.searchParams.get("transfer_id") || undefined,
    event_type: url.searchParams.get("event_type") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    scope: url.searchParams.get("scope") || undefined,
    verify: url.searchParams.get("verify") || undefined,
    after_seq: url.searchParams.get("after_seq") || undefined,
    limit: url.searchParams.get("limit") || undefined,
    export: url.searchParams.get("export") || undefined,
  };

  const parsed = auditQuerySchema.safeParse(rawParams);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid audit query parameters.",
      },
      400,
    );
  }

  const {
    transfer_id,
    event_type,
    from,
    to,
    scope,
    verify,
    after_seq,
    limit,
    export: exportFormat,
  } = parsed.data;

  if (exportFormat) {
    const violation = checkAuditExportEntitlement(session.user.planTier);
    if (violation) {
      return planUpgradeRequiredResponse(violation);
    }
  }

  if (scope === "mine" || verify === "1") {
    const scopeDenied = assertApiKeyOrgAccess(session, null);
    if (scopeDenied) return scopeDenied;
  }

  // Keyset-paginated chain scan for client-side Web Crypto SHA-256 verification (C1-M3).
  if (verify === "1") {
    const pageLimit = limit ?? DEFAULT_VERIFY_PAGE_LIMIT;
    const verifyRes = after_seq
      ? await query<AuditRow>(
          `SELECT
             ae.seq::text AS seq,
             ae.id,
             ae.chain_user_id,
             ae.transfer_id,
             ae.actor_user_id,
             ae.event_type,
             ae.ip_hash,
             ae.prev_event_hash,
             ae.event_hash,
             ae.created_at
           FROM audit_events ae
           WHERE ae.chain_user_id = $1
             AND ae.seq > $2::bigint
           ORDER BY ae.seq ASC
           LIMIT $3`,
          [session.user.id, after_seq, pageLimit + 1],
        )
      : await query<AuditRow>(
          `SELECT
             ae.seq::text AS seq,
             ae.id,
             ae.chain_user_id,
             ae.transfer_id,
             ae.actor_user_id,
             ae.event_type,
             ae.ip_hash,
             ae.prev_event_hash,
             ae.event_hash,
             ae.created_at
           FROM audit_events ae
           WHERE ae.chain_user_id = $1
           ORDER BY ae.seq ASC
           LIMIT $2`,
          [session.user.id, pageLimit + 1],
        );

    const hasMore = verifyRes.rows.length > pageLimit;
    const pageRows = verifyRes.rows.slice(0, pageLimit);
    const serializedPage = pageRows.map((row) =>
      serializeAuditRow(row, session.user.id),
    );
    const nextAfterSeq =
      hasMore && serializedPage.length > 0
        ? serializedPage[serializedPage.length - 1]!.seq
        : null;

    return jsonNoStore({
      events: serializedPage,
      has_more: hasMore,
      next_after_seq: nextAfterSeq,
    });
  }

  const conditions: string[] =
    scope === "mine"
      ? ["ae.chain_user_id = $1"]
      : [
          `(
             t.sender_id = $1
             OR (
               t.recipient_id = $1
               AND (
                 COALESCE(t.organization_id, d_scope.organization_id) IS NULL
                 OR EXISTS (
                   SELECT 1
                   FROM organization_members om_rec
                   WHERE om_rec.organization_id = COALESCE(t.organization_id, d_scope.organization_id)
                     AND om_rec.user_id = $1
                     AND om_rec.status = 'active'
                 )
               )
             )
             OR EXISTS (
               SELECT 1
               FROM dropboxes d
               JOIN organization_members om ON om.organization_id = d.organization_id
               WHERE d.id = t.dropbox_id
                 AND om.user_id = $1
                 AND om.status = 'active'
             )
           )`,
        ];
  const values: unknown[] = [session.user.id];

  if (transfer_id) {
    values.push(transfer_id);
    conditions.push(`ae.transfer_id = $${values.length}`);
  }
  if (event_type) {
    values.push(event_type);
    conditions.push(`ae.event_type = $${values.length}`);
  }
  if (from) {
    values.push(new Date(from).toISOString());
    conditions.push(`ae.created_at >= $${values.length}::timestamptz`);
  }
  if (to) {
    values.push(new Date(to).toISOString());
    conditions.push(`ae.created_at <= $${values.length}::timestamptz`);
  }

  if (session.apiKeyOrganizationId) {
    values.push(session.apiKeyOrganizationId);
    conditions.push(
      `COALESCE(t.organization_id, d_scope.organization_id, m_scope.organization_id, b_scope.organization_id, t.storage_org_id) = $${values.length}`,
    );
  }

  const orderClause = transfer_id ? "ORDER BY ae.seq ASC" : "ORDER BY ae.seq DESC";

  const result = await query<AuditRow>(
    `SELECT
       ae.seq::text AS seq,
       ae.id,
       ae.chain_user_id,
       ae.transfer_id,
       ae.actor_user_id,
       ae.event_type,
       ae.ip_hash,
       ae.prev_event_hash,
       ae.event_hash,
       ae.created_at
     FROM audit_events ae
     JOIN transfers t ON t.id = ae.transfer_id
     LEFT JOIN dropboxes d_scope ON d_scope.id = t.dropbox_id
     LEFT JOIN matters m_scope ON m_scope.id = t.matter_id
     LEFT JOIN dispatch_batches b_scope ON b_scope.id = t.batch_id
     WHERE ${conditions.join(" AND ")}
     ${orderClause}
     LIMIT 200`,
    values,
  );

  const serialized = result.rows.map((row) =>
    serializeAuditRow(row, session.user.id),
  );

  if (exportFormat === "csv") {
    const headers = [
      "seq",
      "id",
      "chain_user_id",
      "transfer_id",
      "actor_user_id",
      "event_type",
      "ip_hash_prefix",
      "created_at",
      "prev_event_hash",
      "event_hash",
    ];
    const csvRows = serialized.map((ev) =>
      [
        ev.seq,
        ev.id,
        ev.chain_user_id ?? "",
        ev.transfer_id ?? "",
        ev.actor_user_id ?? "",
        ev.event_type,
        ev.ip_hash_prefix,
        ev.created_at,
        ev.prev_event_hash,
        ev.event_hash,
      ]
        .map(neutralizeCsvCell)
        .join(","),
    );
    return new Response([headers.join(","), ...csvRows].join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="gateward-audit-log.csv"',
        "Cache-Control": "no-store",
      },
    });
  }

  return jsonNoStore({
    events: serialized,
  });
}
