-- M19: Auditor Compliance Pack & Multi-Party Sequential Attestations

-- 1. Support multi-signer confirmation counts (1..5) on transfers and request templates
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS required_attestation_count INTEGER NOT NULL DEFAULT 1
  CHECK (required_attestation_count >= 1 AND required_attestation_count <= 5);

ALTER TABLE request_templates
  ADD COLUMN IF NOT EXISTS required_attestation_count INTEGER NOT NULL DEFAULT 1
  CHECK (required_attestation_count >= 1 AND required_attestation_count <= 5);

-- 2. Extend transfer_attestations from 1 row per transfer to ordered multi-step chains
ALTER TABLE transfer_attestations
  ADD COLUMN IF NOT EXISTS attestation_step INTEGER NOT NULL DEFAULT 1
  CHECK (attestation_step >= 1 AND attestation_step <= 5);

ALTER TABLE transfer_attestations
  ADD COLUMN IF NOT EXISTS previous_attestation_hash CHAR(64);

DO $$
DECLARE
  single_unique_con TEXT;
BEGIN
  -- Drop legacy single-column UNIQUE (transfer_id) constraint while preserving composite/PK constraints
  FOR single_unique_con IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att
      ON att.attrelid = con.conrelid
     AND att.attnum = con.conkey[1]
    WHERE con.conrelid = 'transfer_attestations'::regclass
      AND con.contype = 'u'
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'transfer_id'
  LOOP
    EXECUTE format('ALTER TABLE transfer_attestations DROP CONSTRAINT %I', single_unique_con);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'transfer_attestations'::regclass
      AND conname = 'transfer_attestations_transfer_id_step_key'
  ) THEN
    ALTER TABLE transfer_attestations
      ADD CONSTRAINT transfer_attestations_transfer_id_step_key UNIQUE (transfer_id, attestation_step);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transfer_attestations_transfer_step
  ON transfer_attestations(transfer_id, attestation_step ASC);

-- 3. Extend governance audit events constraint with compliance.pack_exported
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
        'batch.revoked',
        'compliance.pack_exported'
      )
    );
END $$;
