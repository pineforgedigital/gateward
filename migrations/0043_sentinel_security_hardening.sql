-- 0043_sentinel_security_hardening.sql
-- 1. Separate WebAuthn challenge kinds for operator unlock & step-up from standard login.
-- 2. Expand governance_audit_events_event_type_check with failed operator unlock/step-up events.
-- 3. Add abuse_reports(target_id, reporter_ip_hash, created_at DESC) for O(1) duplicate-reporter checks.
-- 4. Add sentinel_telemetry_buckets(scope_type, scope_key, window_minutes, bucket_start DESC) for readBucketSummary().

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'webauthn_challenges'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE webauthn_challenges DROP CONSTRAINT IF EXISTS %I', constraint_name);
  END LOOP;

  ALTER TABLE webauthn_challenges
    ADD CONSTRAINT webauthn_challenges_kind_check
    CHECK (kind IN ('register', 'login', 'operator_unlock', 'operator_step_up'));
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

CREATE INDEX IF NOT EXISTS idx_abuse_reports_target_reporter_created
  ON abuse_reports(target_id, reporter_ip_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_scope_window
  ON sentinel_telemetry_buckets(scope_type, scope_key, window_minutes, bucket_start DESC);
