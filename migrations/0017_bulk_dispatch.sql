-- M16: Bulk Client Dispatch Batches

-- 1. Dispatch Batches container (zero-knowledge: holds no CSVs, filenames, secrets, or keys)
CREATE TABLE IF NOT EXISTS dispatch_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  matter_id UUID REFERENCES matters(id) ON DELETE SET NULL,
  target_dropbox_id UUID REFERENCES dropboxes(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('transfer', 'dropbox_invite')),
  encrypted_batch_label BYTEA,
  recipient_count INT NOT NULL CHECK (recipient_count >= 1 AND recipient_count <= 50),
  dispatched_count INT NOT NULL DEFAULT 0 CHECK (dispatched_count >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dispatch_batches_creator
  ON dispatch_batches(creator_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dispatch_batches_org
  ON dispatch_batches(organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dispatch_batches_matter
  ON dispatch_batches(matter_id)
  WHERE matter_id IS NOT NULL;

-- 2. Link transfers and per-client dropboxes cleanly to optional dispatch_batches
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES dispatch_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_batch_id
  ON transfers(batch_id, created_at ASC)
  WHERE batch_id IS NOT NULL;

ALTER TABLE dropboxes
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES dispatch_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_batch_id
  ON dropboxes(batch_id, created_at ASC)
  WHERE batch_id IS NOT NULL;

-- 3. Extend governance audit events constraint with batch lifecycle events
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
