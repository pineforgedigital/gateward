import { sendEmail, type EmailMessage } from "@/lib/email/mailer";
import { renderSentinelAlertEmail } from "@/lib/email/templates";
import { parseOperatorEmailAllowlist } from "@/lib/operator/allowlist";
import {
  claimPendingSentinelAlerts,
  enqueueSentinelAlert,
  markSentinelAlertResult,
} from "@/lib/sentinel/repository";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";

export interface SentinelAlertDispatchSummary {
  readonly claimed: number;
  readonly sent: number;
  readonly retried: number;
  readonly failed: number;
  readonly degradedEmail: boolean;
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

/**
 * Dispatches claimed pending alerts from `sentinel_alert_outbox`.
 * Uses `FOR UPDATE SKIP LOCKED` lease claiming in `claimPendingSentinelAlerts`
 * and degrades safely to bounded retry when email transport is unavailable.
 */
export async function dispatchPendingSentinelAlerts(options?: {
  readonly limit?: number;
  readonly env?: Record<string, string | undefined>;
  readonly sendEmailFn?: (message: EmailMessage) => Promise<void>;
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

    if (alert.channel === "webhook") {
      await markSentinelAlertResult({
        alertId: alert.id,
        outcome: "suppressed",
        errorMessage: "Webhook alert channel reserved for future batch.",
      });
      continue;
    }

    if (recipients.length === 0 || !emailConfigured || degradedEmail) {
      degradedEmail = true;
      const updated = await markSentinelAlertResult({
        alertId: alert.id,
        outcome: "retry",
        retryDelaySeconds: 300,
        errorMessage:
          recipients.length === 0
            ? "No OPERATOR_EMAILS recipients configured."
            : !emailConfigured
              ? "Outbound email delivery is not configured."
              : "Email alert dispatch temporarily paused due to provider impairment.",
      });
      if (updated?.status === "failed") {
        failed += 1;
        await enqueueSentinelAlert({
          dedupeKey: `fallback:console:${alert.dedupeKey}`,
          channel: "console",
          severity: alert.severity,
          ruleKey: alert.ruleKey,
          containmentId: alert.containmentId,
          cooldownMinutes: 60,
          payload: {
            summary:
              getStringPayloadField(alert.payload, "summary") ??
              `Email alert ${alert.ruleKey ?? "watchdog"} failed after max retries; surfaced to console.`,
            ruleKey: alert.ruleKey,
            extra: { fallback_from_email: true },
          },
        }).catch(() => undefined);
      } else {
        retried += 1;
      }
      continue;
    }

    const summary =
      getStringPayloadField(alert.payload, "summary") ??
      `Sentinel ${alert.severity} alert`;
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
      const updated = await markSentinelAlertResult({
        alertId: alert.id,
        outcome: "retry",
        retryDelaySeconds: delaySeconds,
        errorMessage:
          err instanceof Error ? err.message : "Email alert delivery failed.",
      });
      if (updated?.status === "failed") {
        failed += 1;
        await enqueueSentinelAlert({
          dedupeKey: `fallback:console:${alert.dedupeKey}`,
          channel: "console",
          severity: alert.severity,
          ruleKey: alert.ruleKey,
          containmentId: alert.containmentId,
          cooldownMinutes: 60,
          payload: {
            summary: `${summary} (email delivery permanently failed; surfaced to console)`,
            ruleKey: alert.ruleKey,
            extra: { fallback_from_email: true },
          },
        }).catch(() => undefined);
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
