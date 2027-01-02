import { requireOperatorApiSession } from "@/lib/operator/auth";
import {
  OperatorActionError,
  updateSystemSettingsAction,
} from "@/lib/operator/service";
import { getSystemSettings } from "@/lib/operator/settings";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { updateSystemSettingsSchema } from "@/lib/operator/validation";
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

  const settings = await getSystemSettings();
  return jsonNoStore({ ok: true, settings });
}

export async function PATCH(request: Request): Promise<Response> {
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

  const parsed = updateSystemSettingsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid system settings payload.",
      },
      400,
    );
  }

  if (
    parsed.data.maintenance_mode !== undefined ||
    parsed.data.maintenance_scope !== undefined ||
    parsed.data.maintenance_starts_at !== undefined ||
    parsed.data.maintenance_ends_at !== undefined ||
    parsed.data.maintenance_auto_end !== undefined ||
    parsed.data.maintenance_revoke_sessions !== undefined ||
    parsed.data.signups_paused !== undefined ||
    parsed.data.guest_uploads_paused !== undefined ||
    parsed.data.workspace_writes_paused !== undefined ||
    parsed.data.api_keys_paused !== undefined ||
    parsed.data.non_critical_emails_paused !== undefined ||
    parsed.data.pow_strict_mode !== undefined ||
    parsed.data.signup_auto_code_enabled !== undefined ||
    parsed.data.signup_auto_code_tier !== undefined ||
    parsed.data.signup_auto_code_duration_days !== undefined ||
    parsed.data.signup_auto_code_prefix !== undefined ||
    parsed.data.signup_auto_code_audience !== undefined ||
    parsed.data.signup_auto_code_allowed_domains !== undefined ||
    parsed.data.signup_auto_code_claim_window_days !== undefined ||
    parsed.data.signup_auto_code_max_issued !== undefined ||
    parsed.data.signup_auto_code_skip_org_invites !== undefined
  ) {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  try {
    const settings = await updateSystemSettingsAction({
      input: parsed.data,
      operatorUserId: auth.session.user.id,
      ipHash: hashClientIp(request),
    });

    return jsonNoStore({ ok: true, settings });
  } catch (err) {
    if (err instanceof OperatorActionError) {
      return jsonNoStore({ error: err.message, code: err.code }, err.status);
    }
    throw err;
  }
}
