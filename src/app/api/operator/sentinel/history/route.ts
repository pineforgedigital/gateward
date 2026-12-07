import { z } from "zod";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { resolveSentinelWebhookConfig } from "@/lib/sentinel/alerts";
import {
  getSentinelActivitySummary,
  listFilteredContainments,
} from "@/lib/sentinel/repository";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const historyQuerySchema = z.object({
  window: z.enum(["24h", "7d", "30d"]).default("24h"),
  state: z.enum(["all", "active", "expired", "lifted"]).default("all"),
  triage: z
    .enum(["all", "unreviewed", "confirmed", "false_positive"])
    .default("all"),
  rule: z
    .string()
    .trim()
    .max(64)
    .regex(/^[a-z0-9._-]+$/i)
    .default("all"),
});

const WINDOW_TO_HOURS = {
  "24h": 24,
  "7d": 168,
  "30d": 720,
} as const;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const url = new URL(request.url);
  const parsed = historyQuerySchema.safeParse({
    window: url.searchParams.get("window") ?? undefined,
    state: url.searchParams.get("state") ?? undefined,
    triage: url.searchParams.get("triage") ?? undefined,
    rule: url.searchParams.get("rule") ?? undefined,
  });

  if (!parsed.success) {
    return jsonNoStore(
      { error: "Invalid Sentinel history query parameters." },
      400,
    );
  }

  const { window, state, triage, rule } = parsed.data;
  const windowHours = WINDOW_TO_HOURS[window];

  const [summary, containments] = await Promise.all([
    getSentinelActivitySummary(windowHours),
    listFilteredContainments({
      windowHours,
      state,
      triageStatus: triage,
      ruleKey: rule,
      limit: 50,
    }),
  ]);

  const webhookConfig = resolveSentinelWebhookConfig();

  return jsonNoStore({
    ok: true,
    window,
    windowHours,
    summary,
    containments,
    channels: {
      emailConfigured: isEmailDeliveryConfigured(),
      webhookConfigured: webhookConfig !== null,
      webhookSigned: Boolean(webhookConfig?.secret),
    },
  });
}
