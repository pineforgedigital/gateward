import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  clearOperatorSandboxCookie,
  deleteOperatorSandbox,
  getActiveOperatorSandbox,
  setOperatorSandboxCookie,
  upsertOperatorSandbox,
} from "@/lib/operator/sandbox";
import { getSystemSettings } from "@/lib/operator/settings";
import { operatorSandboxUpsertSchema } from "@/lib/operator/validation";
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

  const [sandbox, liveSettings] = await Promise.all([
    getActiveOperatorSandbox(auth.session),
    getSystemSettings(),
  ]);

  const response = jsonNoStore({
    ok: true,
    sandbox,
    live_settings: liveSettings,
  });
  if (sandbox) {
    response.headers.set("Cache-Control", "private, no-store");
  }
  return response;
}

export async function PUT(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = operatorSandboxUpsertSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid sandbox draft payload.",
      },
      400,
    );
  }

  const sandbox = await upsertOperatorSandbox({
    session: auth.session,
    input: parsed.data,
    ipHash: hashClientIp(request),
  });

  const response = jsonNoStore({ ok: true, sandbox });
  response.headers.set("Cache-Control", "private, no-store");
  setOperatorSandboxCookie(response, sandbox.expires_at);
  return response;
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  await deleteOperatorSandbox({
    session: auth.session,
    ipHash: hashClientIp(request),
  });

  const response = jsonNoStore({ ok: true });
  clearOperatorSandboxCookie(response);
  return response;
}
