import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  getSentinelRuleConfig,
  updateSentinelRuleConfig,
} from "@/lib/sentinel/repository";
import { invalidateSentinelRuleCache } from "@/lib/sentinel/runtime";
import { sentinelRuleUpdateSchema } from "@/lib/sentinel/types";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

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

  const parsed = sentinelRuleUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid Sentinel rule payload.",
      },
      400,
    );
  }

  if (parsed.data.mode === "enforce") {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  const existing = await getSentinelRuleConfig(parsed.data.ruleKey);
  if (!existing) {
    return jsonNoStore({ error: "Sentinel rule not found." }, 404);
  }

  if (existing.mode === "enforce" || parsed.data.mode === "enforce") {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  const updated = await updateSentinelRuleConfig({
    ...parsed.data,
    updatedByUserId: auth.session.user.id,
  });

  if (!updated) {
    return jsonNoStore({ error: "Sentinel rule not found." }, 404);
  }

  invalidateSentinelRuleCache();

  const ipHash = hashClientIp(request);
  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: auth.session.user.id,
      actorUserId: auth.session.user.id,
      eventType: "operator.settings_updated",
      metadata: {
        sentinel_action: "rule_updated",
        rule_key: updated.ruleKey,
        mode: updated.mode,
        weight: updated.weight,
        window_minutes: updated.windowMinutes,
        threshold_count: updated.thresholdCount,
      },
      ipHash,
    });
  });

  return jsonNoStore({ ok: true, rule: updated });
}
