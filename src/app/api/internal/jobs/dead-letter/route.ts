import { query } from "@/lib/db";
import { sanitizeDeadLetterPayload } from "@/lib/jobs/worker";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface DeadLetterJobRow {
  id: string;
  job_type: string;
  payload_json: unknown;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  created_at: Date;
}

export async function GET(request: Request): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

  const res = await query<DeadLetterJobRow>(
    `SELECT id, job_type, payload_json, attempts, max_attempts, last_error, created_at
     FROM background_jobs
     WHERE status = 'dead_letter'
     ORDER BY created_at DESC
     LIMIT 100`,
  );

  return jsonNoStore({
    jobs: res.rows.map((row) => ({
      id: row.id,
      job_type: row.job_type,
      payload: sanitizeDeadLetterPayload(row.job_type, row.payload_json),
      attempts: row.attempts,
      max_attempts: row.max_attempts,
      last_error: row.last_error,
      created_at: row.created_at.toISOString(),
    })),
  });
}
