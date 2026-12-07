import { requireOperatorApiSession } from "@/lib/operator/auth";
import { resolveSentinelWebhookConfig } from "@/lib/sentinel/alerts";
import {
  countActiveGlobalContainments,
  listRecentContainments,
  listRecentSentinelAlerts,
  listSentinelRuleConfigs,
} from "@/lib/sentinel/repository";
import { resolveMaxActiveContainments } from "@/lib/sentinel/scoring";
import { getSentinelRuntimeStats } from "@/lib/sentinel/runtime";
import { collectSentinelHealthSnapshot } from "@/lib/sentinel/watchdogs";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";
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

  const [health, containments, alerts, rules, activeCount] = await Promise.all([
    collectSentinelHealthSnapshot(),
    listRecentContainments(50),
    listRecentSentinelAlerts(50),
    listSentinelRuleConfigs(),
    countActiveGlobalContainments(),
  ]);

  const maxActive = resolveMaxActiveContainments();
  const webhookConfig = resolveSentinelWebhookConfig();

  return jsonNoStore({
    ok: true,
    health,
    containments,
    alerts,
    rules,
    circuit_breaker: {
      active_count: activeCount,
      max_active: maxActive,
      open: activeCount >= maxActive,
    },
    runtime: getSentinelRuntimeStats(),
    channels: {
      emailConfigured: isEmailDeliveryConfigured(),
      webhookConfigured: webhookConfig !== null,
      webhookSigned: Boolean(webhookConfig?.secret),
    },
  });
}
