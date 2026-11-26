-- M15: Branded Firm Portal Home, Cryptographic Client Attestation, and Expiry Reminders

-- 1. Organization Firm Portal configuration
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS portal_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS portal_slug TEXT,
  ADD COLUMN IF NOT EXISTS portal_headline TEXT,
  ADD COLUMN IF NOT EXISTS portal_description TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_portal_slug
  ON organizations(portal_slug)
  WHERE portal_slug IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'organizations'::regclass
      AND conname = 'organizations_portal_slug_format_check'
  ) THEN
    ALTER TABLE organizations
      ADD CONSTRAINT organizations_portal_slug_format_check CHECK (
        portal_slug IS NULL OR (
          char_length(portal_slug) >= 3
          AND char_length(portal_slug) <= 48
          AND portal_slug ~ '^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$'
        )
      );
  END IF;
END $$;

-- 2. Opt-in public portal listing & expiry reminders on Dropboxes
ALTER TABLE dropboxes
  ADD COLUMN IF NOT EXISTS listed_on_portal BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reminder_email TEXT,
  ADD COLUMN IF NOT EXISTS reminder_offset_hours INT,
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_scrubbed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'dropboxes'::regclass
      AND conname = 'dropboxes_reminder_offset_hours_check'
  ) THEN
    ALTER TABLE dropboxes
      ADD CONSTRAINT dropboxes_reminder_offset_hours_check CHECK (
        reminder_offset_hours IS NULL OR reminder_offset_hours IN (6, 24)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_dropboxes_portal_listed
  ON dropboxes(organization_id, created_at DESC)
  WHERE listed_on_portal = TRUE AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_dropboxes_reminder_due
  ON dropboxes(expires_at ASC)
  WHERE reminder_email IS NOT NULL AND reminder_sent_at IS NULL;

-- 3. Attestation flag & expiry reminders on Transfers + Templates
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS require_attestation BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reminder_email TEXT,
  ADD COLUMN IF NOT EXISTS reminder_offset_hours INT,
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_scrubbed_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'transfers'::regclass
      AND conname = 'transfers_reminder_offset_hours_check'
  ) THEN
    ALTER TABLE transfers
      ADD CONSTRAINT transfers_reminder_offset_hours_check CHECK (
        reminder_offset_hours IS NULL OR reminder_offset_hours IN (6, 24)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transfers_reminder_due
  ON transfers(expires_at ASC)
  WHERE reminder_email IS NOT NULL AND reminder_sent_at IS NULL;

ALTER TABLE request_templates
  ADD COLUMN IF NOT EXISTS require_attestation BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Signed Ed25519 Transfer Attestations (`gateward-attestation-v1`)
CREATE TABLE IF NOT EXISTS transfer_attestations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL UNIQUE REFERENCES transfers(id) ON DELETE CASCADE,
  payload_sha256_hex CHAR(64) NOT NULL,
  statement_text TEXT NOT NULL,
  signer_label TEXT,
  attested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  receipt_json JSONB NOT NULL,
  signature_b64u TEXT NOT NULL,
  key_id TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Extend transfer audit & governance event constraints cleanly
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'audit_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE audit_events DROP CONSTRAINT %I', constraint_name);
  END LOOP;

  ALTER TABLE audit_events
    ADD CONSTRAINT audit_events_event_type_check CHECK (
      event_type IN (
        'created',
        'revealed',
        'downloaded',
        'failed_pin',
        'burned_manual',
        'burned_auto',
        'expired_purged',
        'attested'
      )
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
        'reminder.sent'
      )
    );
END $$;
