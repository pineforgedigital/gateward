-- Tightened Operator Admin Console Upgrade:
-- (A) Session Entry Gate (operator_unlocked_until)
-- (B/C) Two-Stage Maintenance Mode (30s Countdown, Hard Lockout & Optional Session Revocation)
-- (D) Private Operator Sandbox Preview Sessions

-- 1. Operator console entry gate timestamp on active sessions
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS operator_unlocked_until TIMESTAMPTZ;

-- 2. Two-stage maintenance scheduling and session revocation controls
ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS maintenance_starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS maintenance_revoke_sessions BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS maintenance_sessions_revoked_at TIMESTAMPTZ;

-- 3. Private per-session Operator Sandbox Preview overrides
CREATE TABLE IF NOT EXISTS operator_sandbox_sessions (
  session_id UUID PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  operator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  preview_plan_tier TEXT CHECK (
    preview_plan_tier IS NULL OR preview_plan_tier IN ('free', 'pro', 'team')
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operator_sandbox_sessions_expires
  ON operator_sandbox_sessions(expires_at);

-- 4. Expand governance_audit_events event_type check constraint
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
        'operator.step_up_verified',
        'operator.console_unlocked',
        'operator.console_locked',
        'operator.maintenance_scheduled',
        'operator.maintenance_cancelled',
        'operator.sandbox_updated',
        'operator.sandbox_exited',
        'operator.sandbox_published'
      )
    );
END $$;
