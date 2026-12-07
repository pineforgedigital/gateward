import type { BadgeVariant, ProgressBarVariant } from "@/components/ui";
import { formatBytes, formatShortTimestamp } from "@/lib/operator/format";
import type {
  SentinelAlertChannel,
  SentinelAlertOutboxRecord,
  SentinelAlertStatus,
  SentinelContainment,
  SentinelContainmentAction,
  SentinelContainmentState,
  SentinelContainmentTargetType,
  SentinelPrimitive,
  SentinelRuleConfig,
  SentinelRuleDomain,
  SentinelRuleMode,
  SentinelSeverity,
  SentinelTriageStatus,
  SentinelWindowMinutes,
} from "@/lib/sentinel/types";
import type {
  SentinelHealthSnapshot,
  SentinelWatchdogCheck,
  SentinelWatchdogId,
  SentinelWatchdogStatus,
} from "@/lib/sentinel/watchdogs";

export type SentinelPostureLevel = "healthy" | "attention" | "action_required";

export interface SentinelOverviewInput {
  readonly health: SentinelHealthSnapshot;
  readonly containments: readonly SentinelContainment[];
  readonly alerts: readonly SentinelAlertOutboxRecord[];
  readonly rules: readonly SentinelRuleConfig[];
  readonly circuit_breaker: {
    readonly active_count: number;
    readonly max_active: number;
    readonly open: boolean;
  };
}

export interface SentinelPostureSummary {
  readonly level: SentinelPostureLevel;
  readonly label: string;
  readonly badgeVariant: BadgeVariant;
  readonly headline: string;
  readonly summary: string;
  readonly activeContainments: number;
  readonly maxContainments: number;
  readonly circuitOpen: boolean;
  readonly pendingAlerts: number;
  readonly failedAlerts: number;
  readonly totalAlerts: number;
  readonly enforcingRules: number;
  readonly shadowRules: number;
  readonly offRules: number;
  readonly unhealthyChecks: number;
  readonly warningChecks: number;
  readonly totalChecks: number;
}

export interface SentinelTechnicalItem {
  readonly label: string;
  readonly key: string;
  readonly value: string;
  readonly mono?: boolean;
}

export interface SentinelWatchdogMeter {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly detail: string;
  readonly variant: ProgressBarVariant;
}

export interface SentinelWatchdogHighlight {
  readonly label: string;
  readonly value: string;
}

export interface SentinelWatchdogPresentation {
  readonly id: SentinelWatchdogId;
  readonly title: string;
  readonly purpose: string;
  readonly statusLabel: string;
  readonly badgeVariant: BadgeVariant;
  readonly summary: string;
  readonly nextStepHint: string;
  readonly meter: SentinelWatchdogMeter | null;
  readonly highlights: readonly SentinelWatchdogHighlight[];
  readonly defaultOpenDetails: boolean;
  readonly technicalItems: readonly SentinelTechnicalItem[];
}

export interface SentinelRuleDraft {
  readonly mode: SentinelRuleMode;
  readonly weight: string;
  readonly windowMinutes: SentinelWindowMinutes;
  readonly thresholdCount: string;
  readonly containmentTtlMinutes: string;
}

export function deriveSentinelPosture(
  overview: SentinelOverviewInput,
): SentinelPostureSummary {
  const unhealthyChecks = overview.health.checks.filter(
    (c) => c.status === "degraded" || c.status === "critical",
  ).length;
  const warningChecks = overview.health.checks.filter(
    (c) => c.status === "warning",
  ).length;
  const totalChecks = overview.health.checks.length;

  const pendingAlerts = overview.alerts.filter(
    (a) => a.status === "pending",
  ).length;
  const failedAlerts = overview.alerts.filter(
    (a) => a.status === "failed",
  ).length;
  const totalAlerts = overview.alerts.length;

  const enforcingRules = overview.rules.filter(
    (r) => r.mode === "enforce",
  ).length;
  const shadowRules = overview.rules.filter((r) => r.mode === "shadow").length;
  const offRules = overview.rules.filter((r) => r.mode === "off").length;

  const activeContainments = overview.circuit_breaker.active_count;
  const maxContainments = overview.circuit_breaker.max_active;
  const circuitOpen = overview.circuit_breaker.open;

  const hasCriticalOrDegraded =
    overview.health.overallStatus === "critical" ||
    overview.health.overallStatus === "degraded" ||
    unhealthyChecks > 0;

  let level: SentinelPostureLevel = "healthy";
  if (hasCriticalOrDegraded || circuitOpen || failedAlerts > 0) {
    level = "action_required";
  } else if (
    overview.health.overallStatus === "warning" ||
    warningChecks > 0 ||
    activeContainments > 0 ||
    pendingAlerts > 0
  ) {
    level = "attention";
  }

  let label = "Healthy";
  let badgeVariant: BadgeVariant = "success";
  let headline = "All systems operating normally";
  let summary =
    "All 5 watchdogs are healthy, no temporary containments are active, and no alerts need review.";

  if (level === "action_required") {
    label = "Action Required";
    badgeVariant = "danger";
    const reasons: string[] = [];
    if (unhealthyChecks > 0) {
      reasons.push(
        `${unhealthyChecks} watchdog${unhealthyChecks === 1 ? " is" : "s are"} degraded or critical`,
      );
    }
    if (circuitOpen) {
      reasons.push(
        `the containment circuit breaker is open (${activeContainments}/${maxContainments})`,
      );
    }
    if (failedAlerts > 0) {
      reasons.push(
        `${failedAlerts} outbox alert${failedAlerts === 1 ? "" : "s"} failed delivery`,
      );
    }
    headline = "Platform intervention needed";
    summary =
      reasons.length > 0
        ? `Sentinel detected ${reasons.join(", ")}. Review the affected panel below.`
        : "Sentinel detected a critical or degraded condition requiring operator attention.";
  } else if (level === "attention") {
    label = "Attention Needed";
    badgeVariant = "warning";
    const notes: string[] = [];
    if (warningChecks > 0) {
      notes.push(
        `${warningChecks} watchdog warning${warningChecks === 1 ? "" : "s"}`,
      );
    }
    if (activeContainments > 0) {
      notes.push(
        `${activeContainments} active containment${activeContainments === 1 ? "" : "s"}`,
      );
    }
    if (pendingAlerts > 0) {
      notes.push(
        `${pendingAlerts} queued alert${pendingAlerts === 1 ? "" : "s"}`,
      );
    }
    headline = "Minor items to review";
    summary = `Sentinel is operating normally with ${notes.join(", ")}.`;
  }

  return {
    level,
    label,
    badgeVariant,
    headline,
    summary,
    activeContainments,
    maxContainments,
    circuitOpen,
    pendingAlerts,
    failedAlerts,
    totalAlerts,
    enforcingRules,
    shadowRules,
    offRules,
    unhealthyChecks,
    warningChecks,
    totalChecks,
  };
}

export function getWatchdogStatusMeta(status: SentinelWatchdogStatus): {
  readonly label: string;
  readonly badgeVariant: BadgeVariant;
} {
  switch (status) {
    case "healthy":
      return { label: "Healthy", badgeVariant: "success" };
    case "warning":
      return { label: "Warning", badgeVariant: "warning" };
    case "degraded":
      return { label: "Degraded", badgeVariant: "danger" };
    case "critical":
      return { label: "Critical", badgeVariant: "danger" };
  }
}

const WATCHDOG_COPY: Record<
  SentinelWatchdogId,
  {
    readonly title: string;
    readonly purpose: string;
    readonly healthyHint: string;
    readonly warningHint: string;
    readonly criticalHint: string;
  }
> = {
  email_quota: {
    title: "Email delivery & daily quota",
    purpose:
      "Tracks outbound transactional email volume and delivery failures against the daily cap.",
    healthyHint: "Outbound email delivery is flowing within daily quota.",
    warningHint:
      "Watch retry queue and daily quota headroom; consider switching to Resend or raising quota if intentional.",
    criticalHint:
      "Check SMTP/Resend credentials and dead-letter email jobs immediately; email alerts are paused to prevent retry loops.",
  },
  storage_reaper: {
    title: "Encrypted storage & expiration reaper",
    purpose:
      "Monitors ciphertext bucket reachability, storage quota, and expired link cleanup.",
    healthyHint: "Object storage is reachable and expired payloads are purging on schedule.",
    warningHint:
      "Run a watchdog sweep or verify the background reaper worker is clearing expired transfers.",
    criticalHint:
      "Verify S3/R2 bucket connectivity and run a cleanup sweep if expired ciphertext is accumulating.",
  },
  database_pool: {
    title: "PostgreSQL & connection pool",
    purpose:
      "Monitors database responsiveness and active vs. waiting connection pool capacity.",
    healthyHint: "Database latency and connection pool utilization are well within limits.",
    warningHint:
      "Monitor query latency and pool saturation during traffic spikes.",
    criticalHint:
      "Investigate database connectivity, slow queries, or pool exhaustion immediately.",
  },
  worker_queues: {
    title: "Background worker & job queues",
    purpose:
      "Tracks pending, retrying, overdue, and dead-letter background worker jobs.",
    healthyHint: "Background jobs are draining smoothly with zero dead-letter items.",
    warningHint:
      "Check Worker & Queues to confirm retrying or overdue jobs clear on the next pass.",
    criticalHint:
      "Inspect dead-letter jobs in Worker & Queues and verify the background worker process is running.",
  },
  webhooks_billing: {
    title: "Webhooks & billing deliveries",
    purpose:
      "Tracks outbound workspace webhook delivery health and recent billing events.",
    healthyHint: "Webhook endpoints and billing event processors are keeping up cleanly.",
    warningHint:
      "Some webhook deliveries are retrying; check endpoint availability if retries continue.",
    criticalHint:
      "Dead-letter webhook deliveries occurred in the last 24h; inspect Worker & Queues for failing endpoints.",
  },
};

const METRIC_LABELS: Record<string, string> = {
  provider: "Mail transport",
  configured: "Transport configured",
  sent_24h: "Sent (24h)",
  daily_quota: "Daily quota",
  failed_24h: "Retrying (24h)",
  dead_letter_24h: "Dead-letter (24h)",
  storage_healthy: "Bucket reachable",
  active_bytes: "Active ciphertext",
  quota_bytes: "Storage quota",
  unpurged_transfers: "Unpurged expired/burned",
  db_healthy: "Database reachable",
  latency_ms: "Probe latency",
  pool_total: "Pool total connections",
  pool_idle: "Pool idle connections",
  pool_waiting: "Pool waiting clients",
  pool_max: "Pool max size",
  pending: "Pending jobs",
  failed: "Retrying jobs",
  dead_letter: "Dead-letter jobs",
  overdue_15m: "Overdue (>15m)",
  last_completed_at: "Last completed job",
  webhook_pending_24h: "Pending webhooks (24h)",
  webhook_failed_24h: "Retrying webhooks (24h)",
  webhook_dead_letter_24h: "Dead-letter webhooks (24h)",
  billing_events_24h: "Billing events (24h)",
};

export function formatWatchdogMetricValue(
  key: string,
  val: SentinelPrimitive,
): string {
  if (val === null) return "none";
  if (typeof val === "boolean") return val ? "yes" : "no";
  if (typeof val === "number") {
    if (key.includes("bytes")) return formatBytes(val);
    if (key.endsWith("_ms")) return `${val} ms`;
    return String(val);
  }
  if (key.endsWith("_at")) {
    return formatShortTimestamp(val);
  }
  return val;
}

function asNumberMetric(
  metrics: Readonly<Record<string, SentinelPrimitive>>,
  key: string,
): number {
  const val = metrics[key];
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

function meterVariantForRatio(
  status: SentinelWatchdogStatus,
  value: number,
  max: number,
): ProgressBarVariant {
  if (status === "critical" || status === "degraded") return "danger";
  const ratio = max > 0 ? value / max : 0;
  if (status === "warning" || ratio >= 0.8) return "warning";
  return "accent";
}

export function getWatchdogPresentation(
  check: SentinelWatchdogCheck,
): SentinelWatchdogPresentation {
  const copy = WATCHDOG_COPY[check.id];
  const statusMeta = getWatchdogStatusMeta(check.status);

  const nextStepHint =
    check.status === "healthy"
      ? copy.healthyHint
      : check.status === "warning"
        ? copy.warningHint
        : copy.criticalHint;

  let meter: SentinelWatchdogMeter | null = null;
  let highlights: SentinelWatchdogHighlight[] = [];

  if (check.id === "email_quota") {
    const sent = asNumberMetric(check.metrics, "sent_24h");
    const quota = Math.max(1, asNumberMetric(check.metrics, "daily_quota"));
    const provider =
      check.metrics.provider === "resend" ? "Resend API" : "SMTP";
    meter = {
      label: `Daily email volume (${provider})`,
      value: sent,
      max: quota,
      detail: `${sent} / ${quota} sent (24h)`,
      variant: meterVariantForRatio(check.status, sent, quota),
    };
  } else if (check.id === "storage_reaper") {
    const active = asNumberMetric(check.metrics, "active_bytes");
    const quota = Math.max(1, asNumberMetric(check.metrics, "quota_bytes"));
    const unpurged = asNumberMetric(check.metrics, "unpurged_transfers");
    meter = {
      label: "Active ciphertext footprint",
      value: active,
      max: quota,
      detail: `${formatBytes(active)} / ${formatBytes(quota)} · ${unpurged} unpurged`,
      variant: meterVariantForRatio(check.status, active, quota),
    };
  } else if (check.id === "database_pool") {
    const total = asNumberMetric(check.metrics, "pool_total");
    const max = Math.max(1, asNumberMetric(check.metrics, "pool_max"));
    const latency = asNumberMetric(check.metrics, "latency_ms");
    meter = {
      label: "Connection pool usage",
      value: total,
      max,
      detail: `${total} / ${max} connections · ${latency} ms`,
      variant: meterVariantForRatio(check.status, total, max),
    };
  } else if (check.id === "worker_queues") {
    highlights = [
      {
        label: "Pending",
        value: String(asNumberMetric(check.metrics, "pending")),
      },
      {
        label: "Retrying",
        value: String(asNumberMetric(check.metrics, "failed")),
      },
      {
        label: "Dead-letter",
        value: String(asNumberMetric(check.metrics, "dead_letter")),
      },
    ];
  } else if (check.id === "webhooks_billing") {
    highlights = [
      {
        label: "Billing (24h)",
        value: String(asNumberMetric(check.metrics, "billing_events_24h")),
      },
      {
        label: "Pending",
        value: String(asNumberMetric(check.metrics, "webhook_pending_24h")),
      },
      {
        label: "Dead-letter",
        value: String(asNumberMetric(check.metrics, "webhook_dead_letter_24h")),
      },
    ];
  }

  const technicalItems: SentinelTechnicalItem[] = [
    {
      label: "Watchdog ID",
      key: "watchdog_id",
      value: check.id,
      mono: true,
    },
    ...Object.entries(check.metrics).map(([key, value]) => ({
      label: METRIC_LABELS[key] ?? key,
      key,
      value: formatWatchdogMetricValue(key, value),
      mono: true,
    })),
  ];

  return {
    id: check.id,
    title: copy.title,
    purpose: copy.purpose,
    statusLabel: statusMeta.label,
    badgeVariant: statusMeta.badgeVariant,
    summary: check.summary,
    nextStepHint,
    meter,
    highlights,
    defaultOpenDetails:
      check.status === "degraded" || check.status === "critical",
    technicalItems,
  };
}

export function getContainmentActionMeta(action: SentinelContainmentAction): {
  readonly label: string;
  readonly summary: string;
} {
  switch (action) {
    case "pow_step_up":
      return {
        label: "Proof-of-Work step-up",
        summary:
          "Temporarily increases browser Proof-of-Work challenge difficulty on public requests.",
      };
    case "rate_limit_tighten":
      return {
        label: "Tighter rate limits",
        summary:
          "Temporarily halves allowed request volume for this target until expiry.",
      };
    case "upload_cooldown":
      return {
        label: "Upload cooldown",
        summary:
          "Temporarily pauses new encrypted upload reservations (HTTP 429 with Retry-After).",
      };
    case "link_creation_pause":
      return {
        label: "Link creation pause",
        summary:
          "Temporarily pauses creating new private transfer links (HTTP 429 with Retry-After).",
      };
    case "guest_access_throttle":
      return {
        label: "Guest unlock throttle",
        summary:
          "Temporarily slows repeated PIN or OTP unlock attempts on public delivery links.",
      };
  }
}

export function getContainmentTargetLabel(
  targetType: SentinelContainmentTargetType,
): string {
  switch (targetType) {
    case "user":
      return "User account";
    case "org":
      return "Organization";
    case "ip_hash":
      return "Hashed IP address";
    case "resource":
      return "Encrypted resource";
  }
}

export function getContainmentStateMeta(state: SentinelContainmentState): {
  readonly label: string;
  readonly badgeVariant: BadgeVariant;
} {
  switch (state) {
    case "active":
      return { label: "Active", badgeVariant: "warning" };
    case "lifted":
      return { label: "Lifted", badgeVariant: "success" };
    case "expired":
      return { label: "Expired", badgeVariant: "neutral" };
  }
}

export function describeContainment(
  containment: SentinelContainment,
  rules: readonly SentinelRuleConfig[],
): {
  readonly title: string;
  readonly summary: string;
  readonly targetPrefix: string;
  readonly targetLabel: string;
  readonly actionLabel: string;
  readonly stateMeta: {
    readonly label: string;
    readonly badgeVariant: BadgeVariant;
  };
} {
  const actionMeta = getContainmentActionMeta(containment.actionType);
  const targetLabel = getContainmentTargetLabel(containment.targetType);
  const stateMeta = getContainmentStateMeta(containment.state);
  const matchedRule = rules.find((r) => r.ruleKey === containment.ruleKey);
  const ruleName = matchedRule?.displayName ?? containment.ruleKey;
  const targetPrefix = containment.targetId.slice(0, 12);

  let summary: string;
  if (containment.state === "active") {
    summary = `${actionMeta.summary} Applies to a ${targetLabel.toLowerCase()} until ${formatShortTimestamp(containment.expiresAt)}, when it lifts automatically.`;
  } else if (containment.state === "lifted") {
    summary = containment.liftReason
      ? `Lifted early by an operator (${containment.liftReason}).`
      : "Lifted early by an operator before scheduled expiration.";
  } else {
    summary = `Ended automatically at ${formatShortTimestamp(containment.expiresAt)} with no permanent block.`;
  }

  return {
    title: `${actionMeta.label} — ${ruleName}`,
    summary,
    targetPrefix,
    targetLabel,
    actionLabel: actionMeta.label,
    stateMeta,
  };
}

export function getAlertSeverityMeta(severity: SentinelSeverity): {
  readonly label: string;
  readonly badgeVariant: BadgeVariant;
} {
  switch (severity) {
    case "critical":
      return { label: "Critical", badgeVariant: "danger" };
    case "high":
      return { label: "High", badgeVariant: "danger" };
    case "medium":
      return { label: "Medium", badgeVariant: "warning" };
    case "low":
      return { label: "Low", badgeVariant: "neutral" };
    case "info":
      return { label: "Info", badgeVariant: "info" };
  }
}

export function getAlertChannelLabel(channel: SentinelAlertChannel): string {
  switch (channel) {
    case "console":
      return "Console";
    case "email":
      return "Email";
    case "webhook":
      return "Webhook";
  }
}

export function getAlertStatusMeta(status: SentinelAlertStatus): {
  readonly label: string;
  readonly badgeVariant: BadgeVariant;
} {
  switch (status) {
    case "sent":
      return { label: "Delivered", badgeVariant: "success" };
    case "pending":
      return { label: "Queued", badgeVariant: "warning" };
    case "suppressed":
      return { label: "Suppressed (cooldown)", badgeVariant: "neutral" };
    case "failed":
      return { label: "Delivery failed", badgeVariant: "danger" };
  }
}

export function describeAlert(
  alert: SentinelAlertOutboxRecord,
  rules: readonly SentinelRuleConfig[],
): {
  readonly title: string;
  readonly summary: string;
  readonly severityMeta: {
    readonly label: string;
    readonly badgeVariant: BadgeVariant;
  };
  readonly channelLabel: string;
  readonly statusMeta: {
    readonly label: string;
    readonly badgeVariant: BadgeVariant;
  };
  readonly defaultOpenDetails: boolean;
} {
  const matchedRule = alert.ruleKey
    ? rules.find((r) => r.ruleKey === alert.ruleKey)
    : undefined;
  const watchdogId =
    typeof alert.payload.watchdog_id === "string"
      ? (alert.payload.watchdog_id as SentinelWatchdogId)
      : null;
  const watchdogTitle =
    watchdogId && watchdogId in WATCHDOG_COPY
      ? WATCHDOG_COPY[watchdogId].title
      : null;

  const title =
    matchedRule?.displayName ??
    watchdogTitle ??
    (alert.ruleKey ? alert.ruleKey : "Sentinel system alert");

  const summary =
    typeof alert.payload.summary === "string" &&
    alert.payload.summary.trim().length > 0
      ? alert.payload.summary
      : "Masked metadata-only alert generated by Sentinel.";

  return {
    title,
    summary,
    severityMeta: getAlertSeverityMeta(alert.severity),
    channelLabel: getAlertChannelLabel(alert.channel),
    statusMeta: getAlertStatusMeta(alert.status),
    defaultOpenDetails: alert.status === "failed",
  };
}

export function getRuleDomainLabel(domain: SentinelRuleDomain): string {
  switch (domain) {
    case "auth":
      return "Authentication";
    case "transfer":
      return "Transfers";
    case "abuse":
      return "Abuse & safety";
    case "quota":
      return "Storage & quotas";
    case "network":
      return "Network & PoW";
  }
}

export function getRuleModeMeta(mode: SentinelRuleMode): {
  readonly label: string;
  readonly optionLabel: string;
  readonly description: string;
  readonly badgeVariant: BadgeVariant;
} {
  switch (mode) {
    case "off":
      return {
        label: "Off",
        optionLabel: "Off — paused",
        description: "Rule is paused; signals are not scored.",
        badgeVariant: "neutral",
      };
    case "shadow":
      return {
        label: "Shadow",
        optionLabel: "Shadow — observe only",
        description:
          "Logs console alerts when triggered without affecting users.",
        badgeVariant: "warning",
      };
    case "enforce":
      return {
        label: "Enforce",
        optionLabel: "Enforce — active defense",
        description:
          "Applies temporary, reversible containments (requires step-up).",
        badgeVariant: "danger",
      };
  }
}

export function describeRuleConsequence(rule: SentinelRuleConfig): string {
  const actionMeta = getContainmentActionMeta(rule.containmentAction);
  if (rule.mode === "off") {
    return `Currently paused. If enabled, triggers at ${rule.thresholdCount} events in ${rule.windowMinutes}m (weight ${rule.weight}) for ${actionMeta.label.toLowerCase()}.`;
  }
  if (rule.mode === "shadow") {
    return `Logs an alert at ${rule.thresholdCount} events in ${rule.windowMinutes}m (weight ${rule.weight}). In Enforce mode, applies ${actionMeta.label.toLowerCase()} for ${rule.containmentTtlMinutes}m.`;
  }
  return `Active defense: triggers at ${rule.thresholdCount} events in ${rule.windowMinutes}m (weight ${rule.weight}) and applies ${actionMeta.label.toLowerCase()} for ${rule.containmentTtlMinutes}m.`;
}

export function isRuleDraftDirty(
  rule: SentinelRuleConfig,
  draft: SentinelRuleDraft | undefined,
): boolean {
  if (!draft) return false;
  return (
    draft.mode !== rule.mode ||
    draft.weight !== String(rule.weight) ||
    draft.windowMinutes !== rule.windowMinutes ||
    draft.thresholdCount !== String(rule.thresholdCount) ||
    draft.containmentTtlMinutes !== String(rule.containmentTtlMinutes)
  );
}

export function requiresEnforceStepUp(
  savedMode: SentinelRuleMode,
  draftMode: SentinelRuleMode,
): boolean {
  return savedMode === "enforce" || draftMode === "enforce";
}

const SIGNAL_TYPE_LABELS: Readonly<Record<string, string>> = {
  "auth.login_failed": "Failed sign-in",
  "auth.mfa_failed": "Failed verification code / MFA",
  "auth.recovery_failed": "Failed account recovery",
  "transfer.created": "Transfer or room item created",
  "transfer.pin_failed": "Wrong recipient PIN",
  "transfer.otp_failed": "Wrong recipient email code",
  "abuse.report_submitted": "Safety report submitted",
  "pow.failed": "Proof-of-Work challenge failed",
  "rate_limit.hit": "Rate limit triggered",
  "quota.exceeded": "Plan or storage quota hit",
};

/**
 * Returns a plain-English label for a Sentinel telemetry signal type.
 */
export function getSignalTypeLabel(signalType: string): string {
  return SIGNAL_TYPE_LABELS[signalType] ?? signalType;
}

/**
 * Maps containment triage status to plain-English badge copy and tone.
 */
export function getTriageStatusMeta(status?: SentinelTriageStatus): {
  readonly label: string;
  readonly badgeVariant: BadgeVariant;
} {
  switch (status) {
    case "confirmed":
      return { label: "Confirmed threat", badgeVariant: "danger" };
    case "false_positive":
      return { label: "False positive", badgeVariant: "neutral" };
    case "unreviewed":
    default:
      return { label: "Unreviewed", badgeVariant: "neutral" };
  }
}
