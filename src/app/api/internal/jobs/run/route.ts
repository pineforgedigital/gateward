import { z } from "zod";
import {
  DEFAULT_JOB_BATCH_LIMIT,
  MAX_JOB_BATCH_LIMIT,
  processJobBatch,
} from "@/lib/jobs/worker";
import { verifyCronBearerToken } from "@/lib/security/cron-auth";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const runJobsSchema = z
  .object({
    limit: z.number().int().min(1).max(MAX_JOB_BATCH_LIMIT).optional(),
    worker_id: z.string().trim().min(1).max(64).optional(),
    job_types: z.array(z.string().trim().min(1).max(64)).max(10).optional(),
  })
  .default({});

export async function POST(request: Request): Promise<Response> {
  if (!verifyCronBearerToken(request.headers.get("authorization"))) {
    return jsonNoStore({ error: "Unauthorized." }, 401);
  }

  let parsedBody: z.infer<typeof runJobsSchema> = {};
  const bodyText = await request.text().catch(() => "");
  if (bodyText.trim().length > 0) {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyText);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
    const parsed = runJobsSchema.safeParse(rawJson);
    if (!parsed.success) {
      return jsonNoStore(
        {
          error: parsed.error.issues[0]?.message ?? "Invalid job runner payload.",
        },
        400,
      );
    }
    parsedBody = parsed.data;
  }

  const summary = await processJobBatch({
    limit: parsedBody.limit ?? DEFAULT_JOB_BATCH_LIMIT,
    workerId: parsedBody.worker_id,
    jobTypes: parsedBody.job_types,
  });

  return jsonNoStore({
    ok: true,
    ...summary,
  });
}
