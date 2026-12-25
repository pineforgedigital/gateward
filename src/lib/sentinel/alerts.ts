import { sendEmail, type EmailMessage } from "@/lib/email/mailer";
import { renderSentinelAlertEmail } from "@/lib/email/templates";
import { parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import {
  assertSafeWebhookTarget,
  isDevLoopbackWebhooksAllowed,
  sendPinnedHttpRequest,
} from "@/lib/security/ssrf";
import {
  claimPendingSentinelAlerts,
  enqueueSentinelAlert,
  markSentinelAlertResult,
} from "@/lib/sentinel/repository";
import type { SentinelAlertOutboxRecord } from "@/lib/sentinel/types";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";
import { signWebhookPayload } from "@/lib/webhooks/signing";

export const SENTINEL_WEBHOOK_TIMEOUT_MS = 10_000;
export const SENTINEL_WEBHOOK_MAX_RESPONSE_BYTES = 4096;

export interface SentinelAlertWebhookConfig {
  readonly url: string;
  readonly secret: string | null;
}

export interface SentinelWebhookRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface SentinelAlertDispatchSummary {
  readonly claimed: number;
  readonly sent: number;
  readonly retried: number;
  readonly failed: number;
  readonly degradedEmail: boolean;
}

/**
 * Resolves outbound Sentinel webhook configuration from environment variables.
 * Returns `null` when `SENTINEL_ALERT_WEBHOOK_URL` is unset or blank.
 */
export function resolveSentinelWebhookConfig(
  env: Record<string, string | undefined> = process.env,
): SentinelAlertWebhookConfig | null {
  const url = env.SENTINEL_ALERT_WEBHOOK_URL?.trim() ?? "";
  if (!url) {
    return null;
  }
  const secret = env.SENTINEL_ALERT_WEBHOOK_SECRET?.trim() || null;
  if (env.NODE_ENV === "production" && !secret) {
    return null;
  }
  return { url, secret };
}

/**
 * Returns `true` when `SENTINEL_ALERT_WEBHOOK_URL` is configured.
 */
export function isSentinelWebhookConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return resolveSentinelWebhookConfig(env) !== null;
}

/**
 * Builds a strictly masked, zero-knowledge webhook envelope from an outbox record.
 */
export function buildSentinelWebhookPayload(
  alert: SentinelAlertOutboxRecord,
  consoleUrl: string,
  occurredAt: string = new Date().toISOString(),
): {
  readonly id: string;
  readonly event: "sentinel.alert";
  readonly occurred_at: string;
  readonly data: {
    readonly dedupeKey: string;
    readonly severity: string;
    readonly ruleKey: string | null;
    readonly containmentId: string | null;
    readonly summary: string;
    readonly targetType: string | null;
    readonly targetPrefix: string | null;
    readonly ipHashPrefix: string | null;
    readonly riskScore: number | null;
    readonly eventCount: number | null;
    readonly containmentAction: string | null;
    readonly expiresAt: string | null;
    readonly consoleUrl: string;
    readonly zeroKnowledge: true;
  };
} {
  return {
    id: alert.id,
    event: "sentinel.alert",
    occurred_at: occurredAt,
    data: {
      dedupeKey: alert.dedupeKey,
      severity: alert.severity,
      ruleKey: alert.ruleKey,
      containmentId: alert.containmentId,
      summary:
        getStringPayloadField(alert.payload, "summary") ??
        `Sentinel ${alert.severity} alert`,
      targetType: getStringPayloadField(alert.payload, "target_type"),
      targetPrefix: getStringPayloadField(alert.payload, "target_prefix"),
      ipHashPrefix: getStringPayloadField(alert.payload, "ip_hash_prefix"),
      riskScore: getNumberPayloadField(alert.payload, "risk_score"),
      eventCount: getNumberPayloadField(alert.payload, "event_count"),
      containmentAction: getStringPayloadField(
        alert.payload,
        "containment_action",
      ),
      expiresAt: getStringPayloadField(alert.payload, "expires_at"),
      consoleUrl,
      zeroKnowledge: true,
    },
  };
}

function resolveSentinelConsoleUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw = env.NEXT_PUBLIC_APP_URL?.trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return `${parsed.origin}/operator`;
      }
    } catch {
      // fallback below
    }
  }
  return "https://gateward.dev/operator";
}

function getStringPayloadField(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): string | null {
  const val = payload[key];
  return typeof val === "string" && val.trim().length > 0 ? val : null;
}

function getNumberPayloadField(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): number | null {
  const val = payload[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

async function recordAlertRetryOrFallback(params: {
  readonly alert: SentinelAlertOutboxRecord;
  readonly summary: string;
  readonly fallbackSummary: string;
  readonly fallbackFlagKey: "fallback_from_email" | "fallback_from_webhook";
  readonly retryDelaySeconds: number;
  readonly errorMessage: string;
}): Promise<"failed" | "retried"> {
  const updated = await markSentinelAlertResult({
    alertId: params.alert.id,
    outcome: "retry",
    retryDelaySeconds: params.retryDelaySeconds,
    errorMessage: params.errorMessage,
  });

  if (updated?.status === "failed") {
    await enqueueSentinelAlert({
      dedupeKey: `fallback:console:${params.alert.dedupeKey}`,
      channel: "console",
      severity: params.alert.severity,
      ruleKey: params.alert.ruleKey,
      containmentId: params.alert.containmentId,
      cooldownMinutes: 60,
      payload: {
        summary: params.fallbackSummary || params.summary,
        ruleKey: params.alert.ruleKey,
        extra: { [params.fallbackFlagKey]: true },
      },
    }).catch(() => undefined);
    return "failed";
  }

  return "retried";
}

async function deliverSentinelWebhookAlert(params: {
  readonly alert: SentinelAlertOutboxRecord;
  readonly webhookConfig: SentinelAlertWebhookConfig;
  readonly consoleUrl: string;
  readonly env: Record<string, string | undefined>;
  readonly sendWebhookFn?: (
    req: SentinelWebhookRequest,
  ) => Promise<{ status: number }>;
}): Promise<void> {
  const payload = buildSentinelWebhookPayload(params.alert, params.consoleUrl);
  const rawBody = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "User-Agent": "Gateward-Sentinel/1.0",
    "Content-Type": "application/json",
    "X-Gateward-Event": "sentinel.alert",
    "X-Gateward-Delivery": params.alert.id,
  };

  if (params.webhookConfig.secret) {
    const signed = await signWebhookPayload(params.webhookConfig.secret, rawBody);
    headers["X-Gateward-Timestamp"] = String(signed.timestamp);
    headers["X-Gateward-Signature"] = signed.header;
  }

  if (params.sendWebhookFn) {
    const res = await params.sendWebhookFn({
      url: params.webhookConfig.url,
      headers,
      body: rawBody,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Sentinel webhook responded with HTTP ${res.status}.`);
    }
    return;
  }

  const ssrf = await assertSafeWebhookTarget(params.webhookConfig.url, {
    allowDevLoopback: isDevLoopbackWebhooksAllowed(params.env),
    isProduction: params.env.NODE_ENV === "production",
  });
  if (!ssrf.ok || !ssrf.normalizedUrl || !ssrf.resolvedAddresses) {
    throw new Error(
      ssrf.error ?? "Sentinel webhook target blocked by SSRF policy.",
    );
  }

  const pinnedRes = await sendPinnedHttpRequest({
    url: ssrf.normalizedUrl,
    resolvedAddresses: ssrf.resolvedAddresses,
    method: "POST",
    headers,
    body: rawBody,
    timeoutMs: SENTINEL_WEBHOOK_TIMEOUT_MS,
    maxResponseBytes: SENTINEL_WEBHOOK_MAX_RESPONSE_BYTES,
  });

  if (pinnedRes.status < 200 || pinnedRes.status >= 300) {
    throw new Error(`Sentinel webhook responded with HTTP ${pinnedRes.status}.`);
  }
}

/**
 * Dispatches claimed pending alerts from `sentinel_alert_outbox`.
 * Uses `FOR UPDATE SKIP LOCKED` lease claiming in `claimPendingSentinelAlerts`
 * and degrades safely to bounded retry when email or webhook transport fails.
 */
export async function dispatchPendingSentinelAlerts(options?: {
  readonly limit?: number;
  readonly env?: Record<string, string | undefined>;
  readonly sendEmailFn?: (message: EmailMessage) => Promise<void>;
  readonly sendWebhookFn?: (
    req: SentinelWebhookRequest,
  ) => Promise<{ status: number }>;
  readonly emailImpaired?: boolean;
}): Promise<SentinelAlertDispatchSummary> {
  const env = options?.env ?? process.env;
  const sendFn = options?.sendEmailFn ?? sendEmail;
  const claimed = await claimPendingSentinelAlerts(options?.limit ?? 25);

  let sent = 0;
  let retried = 0;
  let failed = 0;
  let degradedEmail = Boolean(options?.emailImpaired);

  const recipients = Array.from(parseOperatorEmailAllowlist(env.OPERATOR_EMAILS));
  const emailConfigured = isEmailDeliveryConfigured(env);
  const webhookConfig = resolveSentinelWebhookConfig(env);
  const consoleUrl = resolveSentinelConsoleUrl(env);

  for (const alert of claimed) {
    if (alert.channel === "console") {
      await markSentinelAlertResult({
        alertId: alert.id,
        outcome: "sent",
      });
      sent += 1;
      continue;
    }

    const summary =
      getStringPayloadField(alert.payload, "summary") ??
      `Sentinel ${alert.severity} alert`;

    if (alert.channel === "webhook") {
      if (!webhookConfig) {
        await markSentinelAlertResult({
          alertId: alert.id,
          outcome: "suppressed",
          errorMessage: "SENTINEL_ALERT_WEBHOOK_URL is not configured.",
        });
        continue;
      }

      try {
        await deliverSentinelWebhookAlert({
          alert,
          webhookConfig,
          consoleUrl,
          env,
          sendWebhookFn: options?.sendWebhookFn,
        });
        await markSentinelAlertResult({
          alertId: alert.id,
          outcome: "sent",
        });
        sent += 1;
      } catch (err) {
        const delaySeconds = Math.min(3600, 60 * 2 ** alert.attempts);
        const resolution = await recordAlertRetryOrFallback({
          alert,
          summary,
          fallbackSummary: `${summary} (webhook delivery permanently failed; surfaced to console)`,
          fallbackFlagKey: "fallback_from_webhook",
          retryDelaySeconds: delaySeconds,
          errorMessage:
            err instanceof Error
              ? err.message
              : "Sentinel webhook alert delivery failed.",
        });
        if (resolution === "failed") {
          failed += 1;
        } else {
          retried += 1;
        }
      }
      continue;
    }

    if (recipients.length === 0 || !emailConfigured || degradedEmail) {
      degradedEmail = true;
      const resolution = await recordAlertRetryOrFallback({
        alert,
        summary,
        fallbackSummary:
          getStringPayloadField(alert.payload, "summary") ??
          `Email alert ${alert.ruleKey ?? "watchdog"} failed after max retries; surfaced to console.`,
        fallbackFlagKey: "fallback_from_email",
        retryDelaySeconds: 300,
        errorMessage:
          recipients.length === 0
            ? "No OPERATOR_EMAILS recipients configured."
            : !emailConfigured
              ? "Outbound email delivery is not configured."
              : "Email alert dispatch temporarily paused due to provider impairment.",
      });
      if (resolution === "failed") {
        failed += 1;
      } else {
        retried += 1;
      }
      continue;
    }

    const targetPrefix = getStringPayloadField(alert.payload, "target_prefix");
    const ipHashPrefix = getStringPayloadField(alert.payload, "ip_hash_prefix");
    const riskScore = getNumberPayloadField(alert.payload, "risk_score");
    const containmentAction = getStringPayloadField(
      alert.payload,
      "containment_action",
    );
    const expiresAt = getStringPayloadField(alert.payload, "expires_at");

    try {
      for (const recipient of recipients) {
        const msg = renderSentinelAlertEmail({
          to: recipient,
          severity: alert.severity,
          ruleKey: alert.ruleKey,
          summary,
          targetPrefix,
          ipHashPrefix,
          riskScore,
          containmentAction,
          expiresAt,
          consoleUrl,
        });
        await sendFn(msg);
      }

      await markSentinelAlertResult({
        alertId: alert.id,
        outcome: "sent",
      });
      sent += 1;
    } catch (err) {
      degradedEmail = true;
      const delaySeconds = Math.min(3600, 60 * 2 ** alert.attempts);
      const resolution = await recordAlertRetryOrFallback({
        alert,
        summary,
        fallbackSummary: `${summary} (email delivery permanently failed; surfaced to console)`,
        fallbackFlagKey: "fallback_from_email",
        retryDelaySeconds: delaySeconds,
        errorMessage:
          err instanceof Error ? err.message : "Email alert delivery failed.",
      });
      if (resolution === "failed") {
        failed += 1;
      } else {
        retried += 1;
      }
    }
  }

  return {
    claimed: claimed.length,
    sent,
    retried,
    failed,
    degradedEmail,
  };
}
