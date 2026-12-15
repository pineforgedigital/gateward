import { randomUUID } from "node:crypto";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import type { BetaFeedbackCategory } from "@/lib/email/templates";
import { OperatorActionError } from "@/lib/operator/service";

export const BETA_FEEDBACK_STATUSES = [
  "new",
  "reviewed",
  "planned",
  "shipped",
  "archived",
] as const;
export type BetaFeedbackStatus = (typeof BETA_FEEDBACK_STATUSES)[number];

export const operatorFeedbackQuerySchema = z.object({
  status: z.enum(["all", ...BETA_FEEDBACK_STATUSES]).optional().default("all"),
  category: z
    .enum(["all", "bug", "feature", "ux", "general"])
    .optional()
    .default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  offset: z.coerce.number().int().min(0).max(50_000).optional().default(0),
});

export const operatorFeedbackUpdateSchema = z.object({
  status: z.enum(BETA_FEEDBACK_STATUSES),
  operator_note: z
    .string()
    .trim()
    .max(1000, "Operator note must be 1000 characters or fewer.")
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export interface BetaFeedbackItem {
  readonly id: string;
  readonly category: BetaFeedbackCategory;
  readonly rating: number | null;
  readonly message: string;
  readonly reply_email: string | null;
  readonly user_id: string | null;
  readonly plan_tier: string | null;
  readonly page_path: string | null;
  readonly status: BetaFeedbackStatus;
  readonly operator_note: string | null;
  readonly reviewed_at: string | null;
  readonly created_at: string;
}

export interface OperatorBetaFeedbackListResult {
  readonly items: readonly BetaFeedbackItem[];
  readonly total: number;
  readonly migration_required: boolean;
  readonly summary: {
    readonly total_count: number;
    readonly new_count: number;
    readonly planned_count: number;
    readonly shipped_count: number;
    readonly average_rating: number | null;
  };
}

function isMissingRelationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  return code === "42P01";
}

function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export async function recordBetaFeedbackSubmission(params: {
  category: BetaFeedbackCategory;
  rating: number | null;
  message: string;
  replyEmail: string | null;
  userId: string | null;
  planTier: string | null;
  pagePath: string | null;
}): Promise<{ id: string } | null> {
  if (!isDatabaseConfigured()) {
    return null;
  }

  const normalizedPlanTier =
    params.planTier === "free" ||
    params.planTier === "pro" ||
    params.planTier === "team"
      ? params.planTier
      : null;

  try {
    const id = randomUUID();
    await query(
      `INSERT INTO beta_feedback_submissions (
         id,
         category,
         rating,
         message,
         reply_email,
         user_id,
         plan_tier,
         page_path,
         status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'new')`,
      [
        id,
        params.category,
        params.rating,
        params.message,
        params.replyEmail,
        params.userId,
        normalizedPlanTier,
        params.pagePath,
      ],
    );
    return { id };
  } catch (err) {
    if (isMissingRelationError(err)) {
      return null;
    }
    throw err;
  }
}

export async function listOperatorBetaFeedback(params?: {
  status?: "all" | BetaFeedbackStatus;
  category?: "all" | BetaFeedbackCategory;
  limit?: number;
  offset?: number;
}): Promise<OperatorBetaFeedbackListResult> {
  const statusFilter = params?.status ?? "all";
  const categoryFilter = params?.category ?? "all";
  const limit = Math.min(100, Math.max(1, params?.limit ?? 50));
  const offset = Math.max(0, params?.offset ?? 0);

  const conditions: string[] = [];
  const values: unknown[] = [];

  if (statusFilter !== "all") {
    values.push(statusFilter);
    conditions.push(`status = $${values.length}`);
  }
  if (categoryFilter !== "all") {
    values.push(categoryFilter);
    conditions.push(`category = $${values.length}`);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  values.push(limit);
  const limitIdx = values.length;
  values.push(offset);
  const offsetIdx = values.length;

  try {
    const [rowsRes, summaryRes] = await Promise.all([
      query<{
        id: string;
        category: BetaFeedbackCategory;
        rating: number | null;
        message: string;
        reply_email: string | null;
        user_id: string | null;
        plan_tier: string | null;
        page_path: string | null;
        status: BetaFeedbackStatus;
        operator_note: string | null;
        reviewed_at: Date | null;
        created_at: Date;
        total_count: number;
      }>(
        `SELECT
           id,
           category,
           rating,
           message,
           reply_email,
           user_id,
           plan_tier,
           page_path,
           status,
           operator_note,
           reviewed_at,
           created_at,
           COUNT(*) OVER()::int AS total_count
         FROM beta_feedback_submissions
         ${whereClause}
         ORDER BY created_at DESC
         LIMIT $${limitIdx}
         OFFSET $${offsetIdx}`,
        values,
      ),
      query<{
        total_count: number;
        new_count: number;
        planned_count: number;
        shipped_count: number;
        avg_rating: string | null;
      }>(
        `SELECT
           COUNT(*)::int AS total_count,
           COUNT(*) FILTER (WHERE status = 'new')::int AS new_count,
           COUNT(*) FILTER (WHERE status = 'planned')::int AS planned_count,
           COUNT(*) FILTER (WHERE status = 'shipped')::int AS shipped_count,
           ROUND(AVG(rating)::numeric, 1)::text AS avg_rating
         FROM beta_feedback_submissions`,
      ),
    ]);

    const sRow = summaryRes.rows[0];
    const parsedAvg =
      sRow?.avg_rating !== null && sRow?.avg_rating !== undefined
        ? Number.parseFloat(sRow.avg_rating)
        : Number.NaN;

    return {
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        category: r.category,
        rating: r.rating,
        message: r.message,
        reply_email: r.reply_email,
        user_id: r.user_id,
        plan_tier: r.plan_tier,
        page_path: r.page_path,
        status: r.status,
        operator_note: r.operator_note,
        reviewed_at: r.reviewed_at ? r.reviewed_at.toISOString() : null,
        created_at: r.created_at.toISOString(),
      })),
      total: rowsRes.rows[0]?.total_count ?? 0,
      migration_required: false,
      summary: {
        total_count: sRow?.total_count ?? 0,
        new_count: sRow?.new_count ?? 0,
        planned_count: sRow?.planned_count ?? 0,
        shipped_count: sRow?.shipped_count ?? 0,
        average_rating: Number.isFinite(parsedAvg) ? parsedAvg : null,
      },
    };
  } catch (err) {
    if (isMissingRelationError(err)) {
      return {
        items: [],
        total: 0,
        migration_required: true,
        summary: {
          total_count: 0,
          new_count: 0,
          planned_count: 0,
          shipped_count: 0,
          average_rating: null,
        },
      };
    }
    throw err;
  }
}

export async function updateOperatorBetaFeedback(params: {
  feedbackId: string;
  status: BetaFeedbackStatus;
  operatorNote: string | null;
  operatorUserId: string;
  ipHash: string;
}): Promise<BetaFeedbackItem> {
  try {
    return await withTransaction(async (client) => {
      const updatedRes = await client.query<{
        id: string;
        category: BetaFeedbackCategory;
        rating: number | null;
        message: string;
        reply_email: string | null;
        user_id: string | null;
        plan_tier: string | null;
        page_path: string | null;
        status: BetaFeedbackStatus;
        operator_note: string | null;
        reviewed_at: Date | null;
        created_at: Date;
      }>(
        `UPDATE beta_feedback_submissions
         SET status = $2,
             operator_note = $3,
             reviewed_by_user_id = $4,
             reviewed_at = NOW()
         WHERE id = $1
         RETURNING
           id,
           category,
           rating,
           message,
           reply_email,
           user_id,
           plan_tier,
           page_path,
           status,
           operator_note,
           reviewed_at,
           created_at`,
        [
          params.feedbackId,
          params.status,
          params.operatorNote,
          params.operatorUserId,
        ],
      );

      const row = updatedRes.rows[0];
      if (!row) {
        throw new OperatorActionError(404, "Feedback submission not found.");
      }

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: params.operatorUserId,
        actorUserId: params.operatorUserId,
        eventType: "operator.settings_updated",
        targetId: row.id,
        metadata: {
          action: "beta_feedback_triaged",
          status: params.status,
          category: row.category,
        },
        ipHash: params.ipHash,
      });

      return {
        id: row.id,
        category: row.category,
        rating: row.rating,
        message: row.message,
        reply_email: row.reply_email,
        user_id: row.user_id,
        plan_tier: row.plan_tier,
        page_path: row.page_path,
        status: row.status,
        operator_note: row.operator_note,
        reviewed_at: row.reviewed_at ? row.reviewed_at.toISOString() : null,
        created_at: row.created_at.toISOString(),
      };
    });
  } catch (err) {
    if (isMissingRelationError(err)) {
      throw new OperatorActionError(
        503,
        "Run database migration 0046_sentinel_feedback_and_access_codes.sql first.",
      );
    }
    throw err;
  }
}
