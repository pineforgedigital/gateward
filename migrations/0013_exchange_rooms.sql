-- M11.8: Ephemeral Bi-Directional Client Exchange Rooms (/r/[id]#<roomKey>)

CREATE TABLE IF NOT EXISTS exchange_rooms (
  id UUID PRIMARY KEY,
  creator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  storage_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'burned', 'expired')),
  encrypted_room_meta BYTEA NOT NULL,
  access_verifier_hash TEXT NOT NULL,
  pin_required BOOLEAN NOT NULL DEFAULT FALSE,
  pin_salt BYTEA,
  pin_verifier_hash TEXT,
  pin_failed_attempts INT NOT NULL DEFAULT 0,
  max_items INT NOT NULL DEFAULT 50 CHECK (max_items >= 1 AND max_items <= 100),
  max_total_bytes BIGINT NOT NULL CHECK (max_total_bytes > 0),
  used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  burned_at TIMESTAMPTZ,
  storage_purged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_creator
  ON exchange_rooms (creator_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_org
  ON exchange_rooms (organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_reaper
  ON exchange_rooms (status, expires_at)
  WHERE storage_purged_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_storage_org
  ON exchange_rooms (storage_org_id)
  WHERE storage_org_id IS NOT NULL AND storage_purged_at IS NULL;

CREATE TABLE IF NOT EXISTS room_key_envelopes (
  room_id UUID NOT NULL REFERENCES exchange_rooms(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_key_version INT NOT NULL DEFAULT 1,
  ephemeral_public_key BYTEA NOT NULL,
  wrapped_room_key BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, recipient_user_id)
);

CREATE TABLE IF NOT EXISTS room_items (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES exchange_rooms(id) ON DELETE CASCADE,
  seq BIGSERIAL NOT NULL,
  author_role TEXT NOT NULL CHECK (author_role IN ('host', 'guest')),
  author_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'file')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'purged')),
  encrypted_metadata BYTEA NOT NULL,
  encrypted_note BYTEA,
  chunk_count INT NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  total_size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_size_bytes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_room_items_room_seq
  ON room_items (room_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_room_items_pending_created
  ON room_items (created_at)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS room_item_chunks (
  item_id UUID NOT NULL REFERENCES room_items(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL CHECK (chunk_index >= 0),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  etag TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (item_id, chunk_index)
);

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
        'quorum.approved',
        'domain.added',
        'domain.verified',
        'domain.deleted',
        'billing.plan_changed',
        'room.created',
        'room.burned'
      )
    );
END $$;
