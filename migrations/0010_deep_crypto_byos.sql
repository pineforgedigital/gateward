-- M10: Deep Cryptography Capstone
-- 1. M-of-N Shamir Quorum Dropboxes + Ceremonies
-- 2. Versioned X25519 Identity Key Rotation (user_keys)
-- 3. Envelope-Encrypted BYOS S3/R2 Storage Configs (org_storage_configs)
-- 4. Governance Audit Event Type Extensions

-- 1. Dropboxes Quorum Threshold
ALTER TABLE dropboxes
  ADD COLUMN IF NOT EXISTS quorum_threshold INT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'dropboxes_quorum_threshold_check'
  ) THEN
    ALTER TABLE dropboxes
      ADD CONSTRAINT dropboxes_quorum_threshold_check
      CHECK (quorum_threshold IS NULL OR (quorum_threshold >= 2 AND quorum_threshold <= 10));
  END IF;
END $$;

-- 2. Transfers Recipient Key Version & BYOS Storage Org Tagging
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS recipient_key_version INT;

ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS storage_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL;

-- 3. Per-Member Envelopes Share Index & Key Version
ALTER TABLE transfer_key_envelopes
  ADD COLUMN IF NOT EXISTS share_index SMALLINT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'transfer_key_envelopes_share_index_check'
  ) THEN
    ALTER TABLE transfer_key_envelopes
      ADD CONSTRAINT transfer_key_envelopes_share_index_check
      CHECK (share_index IS NULL OR (share_index >= 1 AND share_index <= 10));
  END IF;
END $$;

ALTER TABLE transfer_key_envelopes
  ADD COLUMN IF NOT EXISTS recipient_key_version INT;

-- 4. Quorum Ceremonies & Peer Approvals
CREATE TABLE IF NOT EXISTS quorum_ceremonies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  initiator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ceremony_public_key BYTEA NOT NULL,
  required_shares INT NOT NULL CHECK (required_shares >= 2 AND required_shares <= 10),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quorum_ceremonies_transfer
  ON quorum_ceremonies(transfer_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS quorum_ceremony_approvals (
  ceremony_id UUID NOT NULL REFERENCES quorum_ceremonies(id) ON DELETE CASCADE,
  approver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ephemeral_public_key BYTEA NOT NULL,
  rewrapped_share BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (ceremony_id, approver_user_id)
);

-- 5. Versioned X25519 Identity Keys + Backfill
CREATE TABLE IF NOT EXISTS user_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version INT NOT NULL CHECK (version >= 1),
  public_key BYTEA NOT NULL,
  encrypted_private_key BYTEA NOT NULL,
  recovery_encrypted_private_key BYTEA,
  status TEXT NOT NULL CHECK (status IN ('active', 'decrypt_only', 'retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rotated_at TIMESTAMPTZ,
  UNIQUE (user_id, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_keys_single_active
  ON user_keys(user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_user_keys_user_version
  ON user_keys(user_id, version DESC);

INSERT INTO user_keys (
  user_id,
  version,
  public_key,
  encrypted_private_key,
  recovery_encrypted_private_key,
  status
)
SELECT
  id,
  1,
  public_key,
  encrypted_private_key,
  recovery_encrypted_private_key,
  'active'
FROM users
ON CONFLICT (user_id, version) DO NOTHING;

-- 6. Organization BYOS S3/R2 Storage Configs
CREATE TABLE IF NOT EXISTS org_storage_configs (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  region TEXT NOT NULL,
  bucket TEXT NOT NULL,
  force_path_style BOOLEAN NOT NULL DEFAULT TRUE,
  encrypted_access_key_id BYTEA NOT NULL,
  encrypted_secret_access_key BYTEA NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  verified_at TIMESTAMPTZ,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Governance Audit Events Check Constraint Extension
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
        'identity_key.rotated',
        'storage.updated',
        'storage.deleted',
        'quorum.approved'
      )
    );
END $$;
