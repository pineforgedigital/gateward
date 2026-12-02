import { requireOperatorApiSession } from "@/lib/operator/auth";
import { retryOperatorDeadLetterJobs } from "@/lib/operator/phase2-service";
import { OperatorActionError } from "@/lib/operator/service";
import { operatorRetryDeadLetterSchema } from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  let rawBody: unknown = {};
  const contentLength = request.headers.get("content-length");
  if (contentLength && contentLength !== "0") {
    try {
      rawBody = await request.json();
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  } else {
    const text = await request.text().catch(() => "");
    if (text.trim().length > 0) {
      try {
        rawBody = JSON.parse(text);
      } catch {
        return jsonNoStore({ error: "Invalid JSON request body." }, 400);
      }
    }
  }

  const parsed = operatorRetryDeadLetterSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid retry filter." },
      400,
    );
  }

  try {
    const result = await retryOperatorDeadLetterJobs({
      jobType: parsed.data.job_type,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, ...result });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
