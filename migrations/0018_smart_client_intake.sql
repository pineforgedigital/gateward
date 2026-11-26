-- M17: Smart Client Intake (Checklist-Style Named File Slots)

-- 1. Checklist document slots belonging to inbound dropboxes
CREATE TABLE IF NOT EXISTS dropbox_checklist_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dropbox_id UUID NOT NULL REFERENCES dropboxes(id) ON DELETE CASCADE,
  slot_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  required BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'approved', 'replacement_requested')),
  latest_transfer_id UUID REFERENCES transfers(id) ON DELETE SET NULL,
  review_note TEXT,
  reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dropbox_id, slot_key)
);

CREATE INDEX IF NOT EXISTS idx_dropbox_checklist_slots_dropbox_order
  ON dropbox_checklist_slots(dropbox_id, sort_order ASC);

-- 2. Link transfers optionally to a specific checklist slot
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS checklist_slot_id UUID REFERENCES dropbox_checklist_slots(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_checklist_slot_id
  ON transfers(checklist_slot_id)
  WHERE checklist_slot_id IS NOT NULL;

-- 3. Store default checklist slot definitions on reusable dropbox templates
ALTER TABLE request_templates
  ADD COLUMN IF NOT EXISTS checklist_slots_json JSONB;

-- 4. Extend governance audit events constraint with checklist slot review events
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
        'batch.revoked'
      )
    );
END $$;
