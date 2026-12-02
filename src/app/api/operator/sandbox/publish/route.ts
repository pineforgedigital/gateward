import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  clearOperatorSandboxCookie,
  getActiveOperatorSandbox,
  publishOperatorSandbox,
} from "@/lib/operator/sandbox";
import { OperatorActionError } from "@/lib/operator/service";
import { getSystemSettings } from "@/lib/operator/settings";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { operatorSandboxPublishSchema } from "@/lib/operator/validation";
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
  const text = await request.text().catch(() => "");
  if (text.trim().length > 0) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return jsonNoStore({ error: "Invalid JSON request body." }, 400);
    }
  }

  const parsed = operatorSandboxPublishSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid sandbox publish options.",
      },
      400,
    );
  }

  const [sandbox, live] = await Promise.all([
    getActiveOperatorSandbox(auth.session),
    getSystemSettings(),
  ]);
  if (!sandbox) {
    return jsonNoStore({ error: "No active sandbox preview found." }, 404);
  }

  if (sandbox.draft_settings.maintenance_mode === true && !live.maintenanceMode) {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  try {
    const { settings } = await publishOperatorSandbox({
      session: auth.session,
      countdownSeconds: parsed.data.countdown_seconds,
      revokeNonOperatorSessions: parsed.data.maintenance_revoke_sessions,
      ipHash: hashClientIp(request),
    });

    const response = jsonNoStore({ ok: true, settings });
    clearOperatorSandboxCookie(response);
    return response;
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message }, err.status);
    }
    throw err;
  }
}
