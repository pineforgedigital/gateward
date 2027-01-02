import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import {
  getDirectEmailSent24hCount,
  resolveResendApiConfig,
  resolveSmtpConfig,
  sendEmail,
} from "@/lib/email/mailer";
import {
  fanOutNotifications,
  sendOperatorUserNotificationEmail,
} from "@/lib/email/notifications";
import { renderOperatorAnnouncementEmail } from "@/lib/email/templates";
import { OperatorActionError } from "@/lib/operator/service";
import type {
  OperatorAnnouncementCategory,
  OperatorEmailAudience,
  OperatorEmailBroadcastInput,
} from "@/lib/operator/validation";
import { isEmailDeliveryConfigured } from "@/lib/status/public-status";

const MAX_BROADCAST_RECIPIENTS = 5000;
const DEFAULT_EMAIL_DAILY_QUOTA = 100;

function resolveDailyEmailQuota(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.SENTINEL_EMAIL_DAILY_QUOTA?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return DEFAULT_EMAIL_DAILY_QUOTA;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_EMAIL_DAILY_QUOTA;
}

export interface OperatorEmailAudienceCounts {
  readonly total_users: number;
  readonly active_users: number;
  readonly verified_active_users: number;
  readonly beta_active_users?: number;
  readonly feedback_active_users?: number;
  readonly suspended_users: number;
}

export interface OperatorEmailBroadcastRecord {
  readonly id: string;
  readonly created_at: string;
  readonly audience: OperatorEmailAudience;
  readonly category: OperatorAnnouncementCategory;
  readonly subject: string;
  readonly total_recipients: number;
  readonly delivered: number;
  readonly queued_for_retry: number;
  readonly failed: number;
}

export interface OperatorEmailDiagnostics {
  readonly transport: "resend" | "smtp" | "unconfigured";
  readonly from_address: string;
  readonly direct_sent_24h: number;
  readonly queue_pending: number;
  readonly queue_failed: number;
  readonly queue_dead_letter: number;
  readonly queue_completed_24h: number;
}

export interface OperatorEmailBroadcastOverview {
  readonly counts: OperatorEmailAudienceCounts;
  readonly email_configured: boolean;
  readonly diagnostics: OperatorEmailDiagnostics;
  readonly recent_broadcasts: readonly OperatorEmailBroadcastRecord[];
}

export interface OperatorEmailDispatchResult {
  readonly total_recipients: number;
  readonly delivered: number;
  readonly queued_for_retry: number;
  readonly failed: number;
  readonly sample_error: string | null;
}

function asAudience(value: unknown): OperatorEmailAudience {
  if (
    value === "all_active" ||
    value === "verified_only" ||
    value === "beta_users" ||
    value === "feedback_submitters" ||
    value === "selected"
  ) {
    return value;
  }
  return "verified_only";
}

function asCategory(value: unknown): OperatorAnnouncementCategory {
  if (
    value === "announcement" ||
    value === "product_update" ||
    value === "maintenance" ||
    value === "security"
  ) {
    return value;
  }
  return "announcement";
}

function asCount(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
}

export async function getOperatorEmailDiagnostics(): Promise<OperatorEmailDiagnostics> {
  const resendCfg = resolveResendApiConfig();
  const smtpCfg = resolveSmtpConfig();
  const configured = isEmailDeliveryConfigured();
  const transport: OperatorEmailDiagnostics["transport"] = resendCfg
    ? "resend"
    : configured
      ? "smtp"
      : "unconfigured";
  const fromAddress = resendCfg?.from ?? smtpCfg.from;

  const queueRes = await query<{
    queue_pending: number;
    queue_failed: number;
    queue_dead_letter: number;
    queue_completed_24h: number;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'pending')::int AS queue_pending,
       COUNT(*) FILTER (WHERE status = 'failed')::int AS queue_failed,
       COUNT(*) FILTER (WHERE status = 'dead_letter')::int AS queue_dead_letter,
       COUNT(*) FILTER (WHERE status = 'completed' AND created_at >= NOW() - INTERVAL '24 hours')::int AS queue_completed_24h
     FROM background_jobs
     WHERE job_type = 'email.send'`,
  );
  const qRow = queueRes.rows[0];

  return {
    transport,
    from_address: fromAddress,
    direct_sent_24h: getDirectEmailSent24hCount(),
    queue_pending: qRow?.queue_pending ?? 0,
    queue_failed: qRow?.queue_failed ?? 0,
    queue_dead_letter: qRow?.queue_dead_letter ?? 0,
    queue_completed_24h: qRow?.queue_completed_24h ?? 0,
  };
}

export async function runOperatorEmailDiagnosticCheck(
  operatorEmail: string,
): Promise<{
  readonly delivered: boolean;
  readonly latency_ms: number;
  readonly transport: OperatorEmailDiagnostics["transport"];
  readonly from_address: string;
  readonly error: string | null;
  readonly diagnostics: OperatorEmailDiagnostics;
}> {
  const startedMs = Date.now();
  const preDiag = await getOperatorEmailDiagnostics();
  let delivered = false;
  let error: string | null = null;

  try {
    const message = renderOperatorAnnouncementEmail({
      to: operatorEmail.trim().toLowerCase(),
      category: "announcement",
      subject: "[Sentinel Check] Email transport healthy",
      heading: "Email transport diagnostic passed",
      body: `Active transport: ${preDiag.transport}\nFrom address: ${preDiag.from_address}\nChecked at: ${new Date().toISOString()}`,
    });
    await sendEmail(message);
    delivered = true;
  } catch (err) {
    error = sanitizeBroadcastError(err);
  }

  const latencyMs = Math.max(1, Date.now() - startedMs);
  const postDiag = await getOperatorEmailDiagnostics();

  return {
    delivered,
    latency_ms: latencyMs,
    transport: postDiag.transport,
    from_address: postDiag.from_address,
    error,
    diagnostics: postDiag,
  };
}

export async function getOperatorEmailBroadcastOverview(): Promise<OperatorEmailBroadcastOverview> {
  const [countsRes, auditRes, diagnostics] = await Promise.all([
    query<{
      total_users: number;
      active_users: number;
      verified_active_users: number;
      beta_active_users: number;
      feedback_active_users: number;
      suspended_users: number;
    }>(
      `SELECT
         COUNT(*)::int AS total_users,
         COUNT(*) FILTER (WHERE u.suspended_at IS NULL)::int AS active_users,
         COUNT(*) FILTER (WHERE u.suspended_at IS NULL AND u.email_verified_at IS NOT NULL)::int AS verified_active_users,
         COUNT(*) FILTER (WHERE u.suspended_at IS NULL AND u.signed_up_during_beta = TRUE)::int AS beta_active_users,
         COUNT(*) FILTER (
           WHERE u.suspended_at IS NULL
             AND EXISTS (
               SELECT 1
               FROM beta_feedback_submissions bf
               WHERE bf.user_id = u.id
                  OR (bf.reply_email IS NOT NULL AND LOWER(bf.reply_email) = LOWER(u.email))
             )
         )::int AS feedback_active_users,
         COUNT(*) FILTER (WHERE u.suspended_at IS NOT NULL)::int AS suspended_users
       FROM users u`,
    ),
    query<{
      id: string;
      metadata_json: Record<string, unknown> | null;
      created_at: Date | string;
    }>(
      `SELECT id, metadata_json, created_at
       FROM governance_audit_events
       WHERE event_type = 'operator.settings_updated'
         AND metadata_json->>'action' = 'email_broadcast'
       ORDER BY seq DESC
       LIMIT 10`,
    ),
    getOperatorEmailDiagnostics(),
  ]);

  const row = countsRes.rows[0];
  const recentBroadcasts: OperatorEmailBroadcastRecord[] = auditRes.rows.map(
    (entry) => {
      const meta = entry.metadata_json ?? {};
      const createdAt =
        entry.created_at instanceof Date
          ? entry.created_at.toISOString()
          : String(entry.created_at);
      return {
        id: entry.id,
        created_at: createdAt,
        audience: asAudience(meta.audience),
        category: asCategory(meta.category),
        subject:
          typeof meta.subject === "string" && meta.subject.length > 0
            ? meta.subject
            : "Gateward announcement",
        total_recipients: asCount(meta.total_recipients),
        delivered: asCount(meta.delivered),
        queued_for_retry: asCount(meta.queued_for_retry),
        failed: asCount(meta.failed),
      };
    },
  );

  return {
    counts: {
      total_users: row?.total_users ?? 0,
      active_users: row?.active_users ?? 0,
      verified_active_users: row?.verified_active_users ?? 0,
      beta_active_users: row?.beta_active_users ?? 0,
      feedback_active_users: row?.feedback_active_users ?? 0,
      suspended_users: row?.suspended_users ?? 0,
    },
    email_configured: isEmailDeliveryConfigured(),
    diagnostics,
    recent_broadcasts: recentBroadcasts,
  };
}

async function resolveTargetEmails(
  input: OperatorEmailBroadcastInput,
  operatorEmail: string,
): Promise<string[]> {
  if (input.test_only) {
    return [operatorEmail.trim().toLowerCase()];
  }

  let rows: Array<{ email: string }> = [];
  if (input.audience === "all_active") {
    const res = await query<{ email: string }>(
      `SELECT email
       FROM users
       WHERE suspended_at IS NULL
       ORDER BY created_at DESC
       LIMIT $1`,
      [MAX_BROADCAST_RECIPIENTS],
    );
    rows = res.rows;
  } else if (input.audience === "verified_only") {
    const res = await query<{ email: string }>(
      `SELECT email
       FROM users
       WHERE suspended_at IS NULL
         AND email_verified_at IS NOT NULL
       ORDER BY created_at DESC
       LIMIT $1`,
      [MAX_BROADCAST_RECIPIENTS],
    );
    rows = res.rows;
  } else if (input.audience === "beta_users") {
    const res = await query<{ email: string }>(
      `SELECT email
       FROM users
       WHERE suspended_at IS NULL
         AND signed_up_during_beta = TRUE
       ORDER BY created_at DESC
       LIMIT $1`,
      [MAX_BROADCAST_RECIPIENTS],
    );
    rows = res.rows;
  } else if (input.audience === "feedback_submitters") {
    const res = await query<{ email: string }>(
      `SELECT u.email
       FROM users u
       WHERE u.suspended_at IS NULL
         AND EXISTS (
           SELECT 1
           FROM beta_feedback_submissions bf
           WHERE bf.user_id = u.id
              OR (bf.reply_email IS NOT NULL AND LOWER(bf.reply_email) = LOWER(u.email))
         )
       ORDER BY u.created_at DESC
       LIMIT $1`,
      [MAX_BROADCAST_RECIPIENTS],
    );
    rows = res.rows;
  } else {
    const res = await query<{ email: string }>(
      `SELECT email
       FROM users
       WHERE id = ANY($1::uuid[])`,
      [input.user_ids],
    );
    rows = res.rows;
  }

  const deduped = new Set<string>();
  for (const row of rows) {
    const normalized = row.email.trim().toLowerCase();
    if (normalized) {
      deduped.add(normalized);
    }
  }
  return Array.from(deduped);
}

function sanitizeBroadcastError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "Email delivery failed.";
  const cleaned = raw
    .replace(/\S+@\S+/g, "[redacted]")
    .replace(/\bre_[A-Za-z0-9_]{6,}/g, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 160);
  return cleaned || "Email delivery failed.";
}

export async function sendOperatorEmailBroadcast(params: {
  input: OperatorEmailBroadcastInput;
  operatorUserId: string;
  operatorEmail: string;
  ipHash: string;
}): Promise<OperatorEmailDispatchResult> {
  const { input, operatorUserId, operatorEmail, ipHash } = params;
  const recipients = await resolveTargetEmails(input, operatorEmail);

  if (recipients.length === 0) {
    throw new OperatorActionError(
      400,
      "No matching user accounts were found for the selected audience.",
    );
  }

  if (!input.test_only) {
    const dailyQuota = resolveDailyEmailQuota();
    const queueUsageRes = await query<{
      used_24h: number;
    }>(
      `SELECT
         (
           COUNT(*) FILTER (WHERE status = 'pending')
           + COUNT(*) FILTER (WHERE status = 'completed' AND created_at >= NOW() - INTERVAL '24 hours')
         )::int AS used_24h
       FROM background_jobs
       WHERE job_type = 'email.send'`,
    );
    const queuedOrSent24h = queueUsageRes.rows[0]?.used_24h ?? 0;
    const totalUsed24h = getDirectEmailSent24hCount() + queuedOrSent24h;
    if (totalUsed24h + recipients.length > dailyQuota) {
      const remaining = Math.max(0, dailyQuota - totalUsed24h);
      throw new OperatorActionError(
        429,
        `Broadcast exceeds remaining daily email quota (${remaining} remaining of ${dailyQuota}).`,
      );
    }
  }

  const effectiveSubject = input.test_only
    ? `[TEST] ${input.subject}`
    : input.subject;

  let delivered = 0;
  let queuedForRetry = 0;
  let failed = 0;
  let sampleError: string | null = null;

  if (input.test_only) {
    try {
      const message = renderOperatorAnnouncementEmail({
        to: recipients[0]!,
        category: input.category,
        subject: effectiveSubject,
        heading: input.heading,
        body: input.body,
        ctaLabel: input.cta_label,
        ctaUrl: input.cta_url,
      });
      await sendEmail(message);
      delivered = 1;
    } catch (err) {
      failed = 1;
      sampleError = sanitizeBroadcastError(err);
    }

    return {
      total_recipients: 1,
      delivered,
      queued_for_retry: queuedForRetry,
      failed,
      sample_error: sampleError,
    };
  }

  if (!input.test_only && recipients.length > 10) {
    await withTransaction(async (client) => {
      const rendered = recipients.map((recipientEmail) =>
        renderOperatorAnnouncementEmail({
          to: recipientEmail,
          category: input.category,
          subject: effectiveSubject,
          heading: input.heading,
          body: input.body,
          ctaLabel: input.cta_label,
          ctaUrl: input.cta_url,
        }),
      );

      const BATCH_SIZE = 250;
      for (let i = 0; i < rendered.length; i += BATCH_SIZE) {
        const chunk = rendered.slice(i, i + BATCH_SIZE);
        const payloads = chunk.map((msg) => JSON.stringify(msg));
        const offsets = chunk.map((_, j) => (i + j) * 0.6);
        await client.query(
          `INSERT INTO background_jobs (job_type, payload_json, status, run_at)
           SELECT 'email.send', p::jsonb, 'pending', NOW() + make_interval(secs => o)
           FROM unnest($1::text[], $2::double precision[]) AS t(p, o)`,
          [payloads, offsets],
        );
      }

      queuedForRetry = rendered.length;

      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: operatorUserId,
        actorUserId: operatorUserId,
        eventType: "operator.settings_updated",
        metadata: {
          action: "email_broadcast",
          audience: input.audience,
          category: input.category,
          subject: input.subject.slice(0, 120),
          total_recipients: recipients.length,
          delivered: 0,
          queued_for_retry: queuedForRetry,
          failed: 0,
          dispatch_mode: "queued",
        },
        ipHash,
      });
    });

    return {
      total_recipients: recipients.length,
      delivered: 0,
      queued_for_retry: queuedForRetry,
      failed: 0,
      sample_error: null,
    };
  }

  const shouldPaceResend =
    recipients.length > 1 &&
    Boolean(process.env.RESEND_API_KEY?.trim()) &&
    process.env.NODE_ENV !== "test";

  await fanOutNotifications(
    recipients,
    async (recipientEmail) => {
      try {
        const message = renderOperatorAnnouncementEmail({
          to: recipientEmail,
          category: input.category,
          subject: effectiveSubject,
          heading: input.heading,
          body: input.body,
          ctaLabel: input.cta_label,
          ctaUrl: input.cta_url,
        });
        const outcome = await sendOperatorUserNotificationEmail(message);
        if (outcome.delivered) {
          delivered += 1;
        } else if (outcome.queuedForRetry) {
          queuedForRetry += 1;
          if (!sampleError && outcome.error) {
            sampleError = outcome.error;
          }
        } else {
          failed += 1;
          if (!sampleError && outcome.error) {
            sampleError = outcome.error;
          }
        }
      } catch (err) {
        failed += 1;
        if (!sampleError) {
          sampleError = sanitizeBroadcastError(err);
        }
      }
      if (shouldPaceResend) {
        await new Promise((resolve) => setTimeout(resolve, 550));
      }
    },
    shouldPaceResend ? 1 : undefined,
  );

  if (!input.test_only) {
    await withTransaction(async (client) => {
      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: operatorUserId,
        actorUserId: operatorUserId,
        eventType: "operator.settings_updated",
        metadata: {
          action: "email_broadcast",
          audience: input.audience,
          category: input.category,
          subject: input.subject.slice(0, 120),
          total_recipients: recipients.length,
          delivered,
          queued_for_retry: queuedForRetry,
          failed,
        },
        ipHash,
      });
    });
  }

  return {
    total_recipients: recipients.length,
    delivered,
    queued_for_retry: queuedForRetry,
    failed,
    sample_error: sampleError,
  };
}
