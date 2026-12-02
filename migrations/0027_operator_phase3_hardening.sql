-- Phase 3 Operator Admin Console Hardening: Blocklist, Session Step-Up & Audit Verification/Export

-- 1. Operator Blocklist (salted IP hashes and normalized lowercase email domains)
CREATE TABLE IF NOT EXISTS operator_blocklist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('ip_hash', 'email_domain')),
  value TEXT NOT NULL,
  value_display TEXT NOT NULL,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_operator_blocklist_active_unique
  ON operator_blocklist(kind, value)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_operator_blocklist_active_lookup
  ON operator_blocklist(kind, expires_at)
  WHERE revoked_at IS NULL;

-- 2. Short-lived session-bound step-up confirmation timestamp (server-side only)
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS operator_step_up_until TIMESTAMPTZ;

-- 3. Expand governance_audit_events event_type check constraint with Phase 3 operator actions
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'governance_audit_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE governance_audit_events DROP CONSTRAINT IF EXISTS %I', constraint_name);
  END LOOP;

  ALTER TABLE governance_audit_events
    ADD CONSTRAINT governance_audit_events_event_type_check CHECK (
      event_type IN (
        'member.invited',
        'member.accepted',
        'member.revoked',
        'member.role_changed',
        'policy.updated',
        'apikey.created',
        'apikey.revoked',
        'webhook.created',
        'webhook.deleted',
        'dropbox.closed',
        'dropbox.slot_reviewed',
        'dropbox.chase_updated',
        'session.revoked',
        'password.changed',
        'password.reset_email',
        'recovery_key.rotated',
        'email.changed',
        'org.ownership_transferred',
        'identity_key.rotated',
        'storage.updated',
        'storage.deleted',
        'quorum.approved',
        'domain.added',
        'domain.verified',
        'domain.deleted',
        'billing.plan_changed',
        'room.created',
        'room.burned',
        'matter.created',
        'matter.burned',
        'template.created',
        'template.deleted',
        'portal.updated',
        'transfer.attested',
        'reminder.sent',
        'batch.created',
        'batch.revoked',
        'compliance.pack_exported',
        'operator.report_triaged',
        'operator.resource_takedown',
        'operator.user_verified',
        'operator.user_suspended',
        'operator.user_unsuspended',
        'operator.user_sessions_revoked',
        'operator.user_plan_overridden',
        'operator.user_deleted',
        'operator.settings_updated',
        'operator.resource_bulk_takedown',
        'operator.resource_expiry_updated',
        'operator.job_retried',
        'operator.jobs_bulk_retried',
        'operator.job_dismissed',
        'operator.reaper_triggered',
        'operator.webhooks_triggered',
        'operator.org_portal_toggled',
        'operator.blocklist_added',
        'operator.blocklist_revoked',
        'operator.audit_verified',
        'operator.audit_exported',
        'operator.step_up_verified'
      )
    );
END $$;
