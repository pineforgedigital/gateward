-- Migration 0041: Organization Email Invitations (Unregistered Teammates) & Self-Serve Extra Team Seats
-- 1. Add users.extra_team_seats (0..250) synced from Stripe Team extra-seat quantities.
-- 2. Create organization_email_invites for pre-signup team invitations with SHA-256 token hashes.
-- 3. Expand governance_audit_events_event_type_check with 'member.invite_revoked' and 'member.joined'.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS extra_team_seats INT NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE users DROP CONSTRAINT IF EXISTS users_extra_team_seats_check;
  ALTER TABLE users
    ADD CONSTRAINT users_extra_team_seats_check
    CHECK (extra_team_seats >= 0 AND extra_team_seats <= 250);
END
$$;

CREATE TABLE IF NOT EXISTS organization_email_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_email_invites_org_email_pending
  ON organization_email_invites(organization_id, email)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_org_email_invites_email_pending
  ON organization_email_invites(email)
  WHERE status = 'pending';

ALTER TABLE governance_audit_events
  DROP CONSTRAINT IF EXISTS governance_audit_events_event_type_check;

ALTER TABLE governance_audit_events
  ADD CONSTRAINT governance_audit_events_event_type_check
  CHECK (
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
      'operator.console_unlocked',
      'operator.console_locked',
      'operator.maintenance_scheduled',
      'operator.maintenance_cancelled',
      'operator.sandbox_updated',
      'operator.sandbox_exited',
      'operator.sandbox_published'
    )
  );
