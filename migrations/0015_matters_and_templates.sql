-- M14: Matters (Zero-Knowledge Client Workspaces) & Reusable Request Templates

CREATE TABLE IF NOT EXISTS matters (
  id UUID PRIMARY KEY,
  creator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'burned')),
  encrypted_matter_meta BYTEA NOT NULL,
  burned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matters_creator
  ON matters(creator_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_matters_org
  ON matters(organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS matter_key_envelopes (
  matter_id UUID NOT NULL REFERENCES matters(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_key_version INT NOT NULL DEFAULT 1,
  ephemeral_public_key BYTEA NOT NULL,
  wrapped_matter_key BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (matter_id, recipient_user_id)
);

CREATE TABLE IF NOT EXISTS request_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  target_kind TEXT NOT NULL CHECK (target_kind IN ('dropbox', 'room', 'transfer')),
  default_ttl_seconds INT NOT NULL DEFAULT 86400 CHECK (
    default_ttl_seconds >= 3600 AND default_ttl_seconds <= 604800
  ),
  require_pin BOOLEAN NOT NULL DEFAULT FALSE,
  burn_after_view BOOLEAN NOT NULL DEFAULT FALSE,
  max_downloads INT CHECK (
    max_downloads IS NULL OR (max_downloads >= 1 AND max_downloads <= 25)
  ),
  max_submissions INT CHECK (
    max_submissions IS NULL OR (max_submissions >= 1 AND max_submissions <= 100)
  ),
  quorum_threshold INT CHECK (
    quorum_threshold IS NULL OR (quorum_threshold >= 2 AND quorum_threshold <= 10)
  ),
  intake_schema_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_request_templates_creator
  ON request_templates(creator_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_request_templates_org
  ON request_templates(organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS matter_id UUID REFERENCES matters(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_matter
  ON transfers(matter_id, created_at DESC)
  WHERE matter_id IS NOT NULL;

ALTER TABLE dropboxes
  ADD COLUMN IF NOT EXISTS matter_id UUID REFERENCES matters(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_matter
  ON dropboxes(matter_id, created_at DESC)
  WHERE matter_id IS NOT NULL;

ALTER TABLE exchange_rooms
  ADD COLUMN IF NOT EXISTS matter_id UUID REFERENCES matters(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_matter
  ON exchange_rooms(matter_id, created_at DESC)
  WHERE matter_id IS NOT NULL;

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
        'template.deleted'
      )
    );
END $$;
