-- Batch G Migration 0040:
-- 1. Support 'paused' status on File Requests (dropboxes).
-- 2. Add guest_uploads_paused, pin_key_mode, wrapped_content_pin_key, and token_epoch to exchange_rooms
--    for read-only guest upload pause and zero-knowledge PIN rotation without chunk re-encryption.
-- 3. Add org_policies.require_member_mfa for Passkey/TOTP MFA enforcement across org resources.
-- 4. Index passkeys(user_id) for fast MFA compliance lookups.
-- 5. Expand governance_audit_events_event_type_check with Batch G audit events.

-- 1. dropboxes.status IN ('active', 'paused', 'closed', 'expired')
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'dropboxes'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE dropboxes DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE dropboxes
    ADD CONSTRAINT dropboxes_status_check
    CHECK (status IN ('active', 'paused', 'closed', 'expired'));
END
$$;

-- 2. exchange_rooms Batch G controls
ALTER TABLE exchange_rooms
  ADD COLUMN IF NOT EXISTS guest_uploads_paused BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE exchange_rooms
  ADD COLUMN IF NOT EXISTS pin_key_mode TEXT NOT NULL DEFAULT 'legacy_ikm';

ALTER TABLE exchange_rooms
  ADD COLUMN IF NOT EXISTS wrapped_content_pin_key BYTEA;

ALTER TABLE exchange_rooms
  ADD COLUMN IF NOT EXISTS token_epoch INT NOT NULL DEFAULT 1;

DO $$
BEGIN
  ALTER TABLE exchange_rooms DROP CONSTRAINT IF EXISTS exchange_rooms_pin_key_mode_check;
  ALTER TABLE exchange_rooms
    ADD CONSTRAINT exchange_rooms_pin_key_mode_check
    CHECK (pin_key_mode IN ('legacy_ikm', 'wrapped_ikm', 'gate_only'));

  ALTER TABLE exchange_rooms DROP CONSTRAINT IF EXISTS exchange_rooms_token_epoch_check;
  ALTER TABLE exchange_rooms
    ADD CONSTRAINT exchange_rooms_token_epoch_check
    CHECK (token_epoch >= 1);
END
$$;

-- 3. org_policies.require_member_mfa
ALTER TABLE org_policies
  ADD COLUMN IF NOT EXISTS require_member_mfa BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. passkeys(user_id) index
CREATE INDEX IF NOT EXISTS idx_passkeys_user_id
  ON passkeys(user_id);

-- 5. Expand governance_audit_events event_type CHECK constraint
ALTER TABLE governance_audit_events
  DROP CONSTRAINT IF EXISTS governance_audit_events_event_type_check;

ALTER TABLE governance_audit_events
  ADD CONSTRAINT governance_audit_events_event_type_check
  CHECK (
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
      'operator.console_unlocked',
      'operator.console_locked',
      'operator.maintenance_scheduled',
      'operator.maintenance_cancelled',
      'operator.sandbox_updated',
      'operator.sandbox_exited',
      'operator.sandbox_published'
    )
  );
