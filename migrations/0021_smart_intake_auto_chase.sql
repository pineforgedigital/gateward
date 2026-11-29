-- M22: Smarter Client Intake & Automated Chasing
-- 1. Extend dropbox_checklist_slots with client instructions, extension hints, strict toggle, and local rename pattern
ALTER TABLE dropbox_checklist_slots
  ADD COLUMN IF NOT EXISTS instructions TEXT,
  ADD COLUMN IF NOT EXISTS accepted_extensions TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS strict_extensions BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS rename_pattern TEXT;

-- 2. Extend dropboxes with local rename pattern and Auto-Chase lifecycle controls
ALTER TABLE dropboxes
  ADD COLUMN IF NOT EXISTS rename_pattern TEXT,
  ADD COLUMN IF NOT EXISTS chase_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS chase_paused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS chase_cancelled_at TIMESTAMPTZ;

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'dropboxes'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%reminder_offset_hours%'
  LOOP
    EXECUTE format('ALTER TABLE dropboxes DROP CONSTRAINT %I', constraint_name);
  END LOOP;

  ALTER TABLE dropboxes
    ADD CONSTRAINT dropboxes_reminder_offset_hours_check
    CHECK (reminder_offset_hours IS NULL OR reminder_offset_hours IN (48, 24, 6, 4));
END $$;

-- 3. Multi-checkpoint escalating checklist reminder schedules (zero email PII stored here)
CREATE TABLE IF NOT EXISTS dropbox_reminder_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dropbox_id UUID NOT NULL REFERENCES dropboxes(id) ON DELETE CASCADE,
  offset_hours INT NOT NULL CHECK (offset_hours IN (48, 24, 6, 4)),
  scheduled_for TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled', 'suppressed')),
  sent_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dropbox_id, offset_hours)
);

CREATE INDEX IF NOT EXISTS idx_dropbox_reminder_schedules_due
  ON dropbox_reminder_schedules(scheduled_for ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_dropbox_reminder_schedules_dropbox
  ON dropbox_reminder_schedules(dropbox_id, scheduled_for ASC);

-- 4. Extend governance audit event types with dropbox.chase_updated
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
    EXECUTE format('ALTER TABLE governance_audit_events DROP CONSTRAINT %I', constraint_name);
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
        'compliance.pack_exported'
      )
    );
END $$;
