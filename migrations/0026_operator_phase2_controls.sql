-- Phase 2 Operator Admin Console: Resources Explorer, Worker & Queues, Organizations Overview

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
        'operator.org_portal_toggled'
      )
    );
END $$;
