import { query } from "@/lib/db";
import { isPeriodicJobUniqueConflict } from "@/lib/jobs/worker";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { jsonNoStore } from "@/lib/transfers/responses";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

  const { id } = await context.params;
  if (!transferIdSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid job identifier." }, 400);
  }

  let res: {
    rows: {
      id: string;
      job_type: string;
      status: string;
      attempts: number;
      run_at: Date;
    }[];
  };
  try {
    res = await query<{
      id: string;
      job_type: string;
      status: string;
      attempts: number;
      run_at: Date;
    }>(
      `UPDATE background_jobs
       SET status = 'pending',
           attempts = 0,
           run_at = NOW(),
           locked_at = NULL,
           locked_by = NULL,
           last_error = NULL,
           completed_at = NULL
       WHERE id = $1
         AND status IN ('dead_letter', 'failed')
         AND NOT (job_type = 'email.send' AND payload_json = '{}'::jsonb)
       RETURNING id, job_type, status, attempts, run_at`,
      [id],
    );
  } catch (error) {
    if (isPeriodicJobUniqueConflict(error)) {
      return jsonNoStore(
        { error: "A periodic job of this type is already queued or running." },
        409,
      );
    }
    throw error;
  }

  const job = res.rows[0];
  if (!job) {
    return jsonNoStore(
      { error: "Retryable failed or dead-letter job not found." },
      404,
    );
  }

  return jsonNoStore({
    ok: true,
    job: {
      id: job.id,
      job_type: job.job_type,
      status: job.status,
      attempts: job.attempts,
      run_at: job.run_at.toISOString(),
    },
  });
}
