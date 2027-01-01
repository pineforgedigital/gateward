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

  const draft = sandbox.draft_settings;
  const touchesProtectedSettings =
    parsed.data.maintenance_revoke_sessions === true ||
    (draft.maintenance_mode !== undefined &&
      draft.maintenance_mode !== live.maintenanceMode) ||
    (draft.maintenance_scope !== undefined &&
      draft.maintenance_scope !== live.maintenanceScope) ||
    (draft.maintenance_starts_at !== undefined &&
      (draft.maintenance_starts_at ?? null) !==
        (live.maintenanceStartsAt ?? null)) ||
    (draft.maintenance_ends_at !== undefined &&
      (draft.maintenance_ends_at ?? null) !== (live.maintenanceEndsAt ?? null)) ||
    (draft.maintenance_auto_end !== undefined &&
      draft.maintenance_auto_end !== live.maintenanceAutoEnd) ||
    (draft.signups_paused !== undefined &&
      draft.signups_paused !== live.signupsPaused) ||
    (draft.guest_uploads_paused !== undefined &&
      draft.guest_uploads_paused !== live.guestUploadsPaused) ||
    (draft.workspace_writes_paused !== undefined &&
      draft.workspace_writes_paused !== live.workspaceWritesPaused) ||
    (draft.api_keys_paused !== undefined &&
      draft.api_keys_paused !== live.apiKeysPaused) ||
    (draft.non_critical_emails_paused !== undefined &&
      draft.non_critical_emails_paused !== live.nonCriticalEmailsPaused) ||
    (draft.pow_strict_mode !== undefined &&
      draft.pow_strict_mode !== live.powStrictMode);

  if (touchesProtectedSettings) {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  try {
    const { settings } = await publishOperatorSandbox({
      session: auth.session,
      countdownSeconds: parsed.data.countdown_seconds,
      revokeNonOperatorSessions: parsed.data.maintenance_revoke_sessions,
      expectedDraft: draft,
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
