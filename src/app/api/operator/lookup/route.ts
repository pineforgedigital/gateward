import { operatorLookupQuerySchema } from "@/lib/abuse/validation";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { lookupResourceMetadata } from "@/lib/operator/service";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const url = new URL(request.url);
  const parsed = operatorLookupQuerySchema.safeParse({
    target_kind: url.searchParams.get("target_kind") ?? "",
    target_id: url.searchParams.get("target_id") ?? "",
  });
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid target_kind or target_id query parameter.",
      },
      400,
    );
  }

  const metadata = await lookupResourceMetadata(
    parsed.data.target_kind,
    parsed.data.target_id,
  );
  return jsonNoStore({ ok: true, metadata });
}
