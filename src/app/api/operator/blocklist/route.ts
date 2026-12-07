import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  addOperatorBlocklistEntry,
  listOperatorBlocklist,
} from "@/lib/operator/blocklist";
import { OperatorActionError } from "@/lib/operator/service";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import {
  operatorAddBlocklistSchema,
  operatorBlocklistQuerySchema,
} from "@/lib/operator/validation";
import { hashClientIp } from "@/lib/security/ip-hash";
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
  const parsed = operatorBlocklistQuerySchema.safeParse({
    include_revoked: url.searchParams.get("include_revoked") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message ?? "Invalid query parameters." },
      400,
    );
  }

  const result = await listOperatorBlocklist({
    includeRevoked: parsed.data.include_revoked,
    kind: parsed.data.kind,
    limit: parsed.data.limit,
    offset: parsed.data.offset,
  });

  return jsonNoStore({ ok: true, ...result });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const stepUp = requireOperatorStepUp(auth.session);
  if (!stepUp.ok) return stepUp.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorAddBlocklistSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid blocklist entry payload.",
      },
      400,
    );
  }

  try {
    const entry = await addOperatorBlocklistEntry({
      input: parsed.data,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });
    return jsonNoStore({ ok: true, entry }, 201);
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
