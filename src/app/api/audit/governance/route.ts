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
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const governanceAuditQuerySchema = z
  .object({
    scope: z.enum(["user", "org"]).default("user"),
    org_id: z.string().uuid().optional(),
    verify: z.enum(["1"]).optional(),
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
  const parsed = governanceAuditQuerySchema.safeParse({
    scope: url.searchParams.get("scope") ?? undefined,
    org_id: url.searchParams.get("org_id") ?? undefined,
    verify: url.searchParams.get("verify") ?? undefined,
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

  const { scope, org_id, verify, export: exportFormat } = parsed.data;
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
    const memberCheck = await query<{ id: string }>(
      `SELECT id
       FROM organization_members
       WHERE organization_id = $1
         AND user_id = $2
         AND status = 'active'
       LIMIT 1`,
      [scopeId, session.user.id],
    );
    if (memberCheck.rows.length === 0) {
      return jsonNoStore(
        { error: "Active organization membership is required." },
        403,
      );
    }
  }

  const isVerify = verify === "1";
  const orderClause = isVerify
    ? "ORDER BY gae.seq ASC"
    : "ORDER BY gae.seq DESC LIMIT 200";

  const res = await query<GovernanceAuditRow>(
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
     ${orderClause}`,
    [scope, scopeId],
  );

  return jsonNoStore({
    scope,
    scope_id: scopeId,
    events: res.rows.map((row) => ({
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
    })),
  });
}
