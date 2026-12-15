import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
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

export interface OperatorEmailAudienceCounts {
  readonly total_users: number;
  readonly active_users: number;
  readonly verified_active_users: number;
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

export interface OperatorEmailBroadcastOverview {
  readonly counts: OperatorEmailAudienceCounts;
  readonly email_configured: boolean;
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

export async function getOperatorEmailBroadcastOverview(): Promise<OperatorEmailBroadcastOverview> {
  const [countsRes, auditRes] = await Promise.all([
    query<{
      total_users: number;
      active_users: number;
      verified_active_users: number;
      suspended_users: number;
    }>(
      `SELECT
         COUNT(*)::int AS total_users,
         COUNT(*) FILTER (WHERE suspended_at IS NULL)::int AS active_users,
         COUNT(*) FILTER (WHERE suspended_at IS NULL AND email_verified_at IS NOT NULL)::int AS verified_active_users,
         COUNT(*) FILTER (WHERE suspended_at IS NOT NULL)::int AS suspended_users
       FROM users`,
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
      suspended_users: row?.suspended_users ?? 0,
    },
    email_configured: isEmailDeliveryConfigured(),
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

  const effectiveSubject = input.test_only
    ? `[TEST] ${input.subject}`
    : input.subject;

  let delivered = 0;
  let queuedForRetry = 0;
  let failed = 0;
  let sampleError: string | null = null;

  await fanOutNotifications(recipients, async (recipientEmail) => {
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
  });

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
