-- 0044_site_controls_and_maintenance.sql
-- 1. Expand system_settings for maintenance scopes, scheduled windows/ETA, auto-end,
--    granular public/workspace traffic gates, and scoped/expiring announcements.
-- 2. Expand governance_audit_events_event_type_check with 'operator.sessions_revoked_global'.

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS maintenance_scope TEXT NOT NULL DEFAULT 'full',
  ADD COLUMN IF NOT EXISTS maintenance_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS maintenance_auto_end BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS maintenance_warning_seconds INTEGER NOT NULL DEFAULT 300,
  ADD COLUMN IF NOT EXISTS workspace_writes_paused BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS api_keys_paused BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS non_critical_emails_paused BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS pow_strict_mode BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS announcement_audience TEXT NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS announcement_cta_label TEXT,
  ADD COLUMN IF NOT EXISTS announcement_cta_href TEXT,
  ADD COLUMN IF NOT EXISTS announcement_expires_at TIMESTAMPTZ;

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'system_settings'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%maintenance_scope%'
        OR pg_get_constraintdef(oid) LIKE '%maintenance_warning_seconds%'
        OR pg_get_constraintdef(oid) LIKE '%announcement_audience%'
      )
  LOOP
    EXECUTE format('ALTER TABLE system_settings DROP CONSTRAINT IF EXISTS %I', constraint_name);
  END LOOP;

  ALTER TABLE system_settings
    ADD CONSTRAINT system_settings_maintenance_scope_check CHECK (
      maintenance_scope IN ('full', 'read_only', 'workspace_only')
    );

  ALTER TABLE system_settings
    ADD CONSTRAINT system_settings_maintenance_warning_seconds_check CHECK (
      maintenance_warning_seconds BETWEEN 0 AND 3600
    );

  ALTER TABLE system_settings
    ADD CONSTRAINT system_settings_announcement_audience_check CHECK (
      announcement_audience IN ('all', 'public', 'workspace', 'status_only')
    );
END $$;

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
        'member.joined',
        'member.invite_revoked',
        'member.revoked',
        'member.role_changed',
        'policy.updated',
        'apikey.created',
        'apikey.revoked',
        'webhook.created',
        'webhook.deleted',
        'transfer.settings_updated',
        'dropbox.closed',
        'dropbox.paused',
        'dropbox.resumed',
        'dropbox.cloned',
        'dropbox.slot_reviewed',
        'dropbox.chase_updated',
        'session.revoked',
        'password.changed',
        'password.reset_email',
        'recovery_key.rotated',
        'email.changed',
        'account.profile_updated',
        'account.metadata_exported',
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
        'room.uploads_paused',
        'room.uploads_resumed',
        'room.pin_rotated',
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
        'operator.sessions_revoked_global',
        'operator.user_totp_reset',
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
        'operator.step_up_failed',
        'operator.console_unlocked',
        'operator.unlock_failed',
        'operator.console_locked',
        'operator.maintenance_scheduled',
        'operator.maintenance_cancelled',
        'operator.sandbox_updated',
        'operator.sandbox_exited',
        'operator.sandbox_published'
      )
    );
END $$;
