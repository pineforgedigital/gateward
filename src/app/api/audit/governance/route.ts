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
import { assertOrgMemberMfa } from "@/lib/orgs/mfa-enforcement";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const DEFAULT_VERIFY_PAGE_LIMIT = 1000;
const MAX_VERIFY_PAGE_LIMIT = 2000;

const governanceAuditQuerySchema = z
  .object({
    scope: z.enum(["user", "org"]).default("user"),
    org_id: z.string().uuid().optional(),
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
    export: z.enum(["json"]).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.scope === "org" && !data.org_id) {
      ctx.addIssue({
        code: "custom",
        path: ["org_id"],
        message: "org_id is required when scope=org.",
      });
    }
  });

interface GovernanceAuditRow {
  seq: string;
  id: string;
  scope_type: "user" | "org";
  scope_id: string;
  actor_user_id: string | null;
  event_type: string;
  target_id: string | null;
  metadata_json: Record<string, unknown>;
  ip_hash: string;
  prev_event_hash: string;
  event_hash: string;
  created_at: Date;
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

  const parsed = governanceAuditQuerySchema.safeParse({
    scope: url.searchParams.get("scope") ?? undefined,
    org_id: url.searchParams.get("org_id") ?? undefined,
    verify: url.searchParams.get("verify") ?? undefined,
    after_seq: url.searchParams.get("after_seq") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    export: url.searchParams.get("export") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid governance audit query parameters.",
      },
      400,
    );
  }

  const {
    scope,
    org_id,
    verify,
    after_seq,
    limit,
    export: exportFormat,
  } = parsed.data;
  const scopeDenied = assertApiKeyOrgAccess(
    session,
    scope === "org" ? (org_id ?? null) : null,
  );
  if (scopeDenied) return scopeDenied;

  if (exportFormat) {
    const violation = checkAuditExportEntitlement(session.user.planTier);
    if (violation) {
      return planUpgradeRequiredResponse(violation);
    }
  }

  const scopeId = scope === "org" ? org_id! : session.user.id;
  if (scope === "org") {
    const memberCheck = await query<{ role: string }>(
      `SELECT role
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [scopeId, session.user.id],
    );
    const role = memberCheck.rows[0]?.role ?? null;
    if (!role) {
      return jsonNoStore(
        { error: "Active organization membership is required." },
        403,
      );
    }
    if (role !== "owner" && role !== "admin") {
      return jsonNoStore(
        { error: "Only organization owners or admins can view organization governance logs." },
        403,
      );
    }
    const mfaDenied = await assertOrgMemberMfa(session.user.id, scopeId);
    if (mfaDenied) return mfaDenied;
  }

  const isVerify = verify === "1";
  const pageLimit = limit ?? DEFAULT_VERIFY_PAGE_LIMIT;

  const res = isVerify
    ? after_seq
      ? await query<GovernanceAuditRow>(
          `SELECT
             gae.seq::text AS seq,
             gae.id,
             gae.scope_type,
             gae.scope_id,
             gae.actor_user_id,
             gae.event_type,
             gae.target_id,
             gae.metadata_json,
             gae.ip_hash,
             gae.prev_event_hash,
             gae.event_hash,
             gae.created_at
           FROM governance_audit_events gae
           WHERE gae.scope_type = $1
             AND gae.scope_id = $2
             AND gae.seq > $3::bigint
           ORDER BY gae.seq ASC
           LIMIT $4`,
          [scope, scopeId, after_seq, pageLimit + 1],
        )
      : await query<GovernanceAuditRow>(
          `SELECT
             gae.seq::text AS seq,
             gae.id,
             gae.scope_type,
             gae.scope_id,
             gae.actor_user_id,
             gae.event_type,
             gae.target_id,
             gae.metadata_json,
             gae.ip_hash,
             gae.prev_event_hash,
             gae.event_hash,
             gae.created_at
           FROM governance_audit_events gae
           WHERE gae.scope_type = $1
             AND gae.scope_id = $2
           ORDER BY gae.seq ASC
           LIMIT $3`,
          [scope, scopeId, pageLimit + 1],
        )
    : await query<GovernanceAuditRow>(
        `SELECT
           gae.seq::text AS seq,
           gae.id,
           gae.scope_type,
           gae.scope_id,
           gae.actor_user_id,
           gae.event_type,
           gae.target_id,
           gae.metadata_json,
           gae.ip_hash,
           gae.prev_event_hash,
           gae.event_hash,
           gae.created_at
         FROM governance_audit_events gae
         WHERE gae.scope_type = $1
           AND gae.scope_id = $2
         ORDER BY gae.seq DESC
         LIMIT 200`,
        [scope, scopeId],
      );

  const hasMore = isVerify && res.rows.length > pageLimit;
  const pageRows = isVerify ? res.rows.slice(0, pageLimit) : res.rows;
  const serializedEvents = pageRows.map((row) => ({
    seq: Number.parseInt(row.seq, 10),
    id: row.id,
    scope_type: row.scope_type,
    scope_id: row.scope_id,
    actor_user_id: row.actor_user_id,
    event_type: row.event_type,
    target_id: row.target_id,
    metadata: row.metadata_json ?? {},
    ip_hash_prefix: row.ip_hash.slice(0, 12),
    prev_event_hash: row.prev_event_hash,
    event_hash: row.event_hash,
    created_at: row.created_at.toISOString(),
  }));
  const nextAfterSeq =
    hasMore && serializedEvents.length > 0
      ? serializedEvents[serializedEvents.length - 1]!.seq
      : null;

  return jsonNoStore({
    scope,
    scope_id: scopeId,
    events: serializedEvents,
    ...(isVerify
      ? {
          has_more: hasMore,
          next_after_seq: nextAfterSeq,
        }
      : {}),
  });
}
