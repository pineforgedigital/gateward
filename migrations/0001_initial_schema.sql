-- Gateward Initial Schema Baseline (v0001)
-- Matches src/lib/db/schema.sql and upgrades pre-email databases idempotently.

-- 1. Users & Zero-Knowledge Account Keys
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_verifier_hash TEXT,
  kdf_salt BYTEA,
  public_key BYTEA NOT NULL,
  encrypted_private_key BYTEA NOT NULL,
  recovery_encrypted_private_key BYTEA NOT NULL,
  org_name TEXT,
  brand_logo_url TEXT,
  brand_accent_hex TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. WebAuthn Passkeys
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key BYTEA NOT NULL,
  counter BIGINT NOT NULL DEFAULT 0,
  transports TEXT[],
  prf_supported BOOLEAN NOT NULL DEFAULT FALSE,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

-- 3. Inbound Encrypted Dropboxes ("Request a File")
CREATE TABLE IF NOT EXISTS dropboxes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  max_size_bytes BIGINT NOT NULL DEFAULT 536870912,
  max_submissions INT NOT NULL DEFAULT 10,
  submission_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Encrypted Transfers (Outbound Magic Links, Inbound Dropboxes & Verified Contact Drops)
CREATE TABLE IF NOT EXISTS transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID REFERENCES users(id) ON DELETE SET NULL,
  recipient_id UUID REFERENCES users(id) ON DELETE SET NULL,
  dropbox_id UUID REFERENCES dropboxes(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outbound_link', 'inbound_dropbox', 'contact_drop')),
  encrypted_metadata BYTEA NOT NULL,
  ephemeral_public_key BYTEA,
  wrapped_mtk BYTEA,
  chunk_count INT NOT NULL CHECK (chunk_count >= 1),
  total_size_bytes BIGINT NOT NULL CHECK (total_size_bytes >= 0),
  burn_after_view BOOLEAN NOT NULL DEFAULT FALSE,
  max_downloads INT,
  download_count INT NOT NULL DEFAULT 0,
  pin_salt BYTEA,
  pin_verifier_hash TEXT,
  failed_pin_attempts INT NOT NULL DEFAULT 0,
  delivery_mode TEXT NOT NULL DEFAULT 'magic_link' CHECK (delivery_mode IN ('magic_link', 'split_key_email')),
  server_key_share BYTEA,
  recipient_email_hash TEXT,
  email_sent_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'expired', 'burned')),
  expires_at TIMESTAMPTZ NOT NULL,
  storage_purged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent column upgrades for existing pre-email databases
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS delivery_mode TEXT NOT NULL DEFAULT 'magic_link';
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS server_key_share BYTEA;
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS recipient_email_hash TEXT;
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'transfers_delivery_mode_check'
      AND conrelid = 'transfers'::regclass
  ) THEN
    ALTER TABLE transfers
      ADD CONSTRAINT transfers_delivery_mode_check
      CHECK (delivery_mode IN ('magic_link', 'split_key_email'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_transfers_sender ON transfers(sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_recipient ON transfers(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_reaper ON transfers(status, expires_at) WHERE storage_purged_at IS NULL;

-- 5. Verified Contacts (Account-to-Account X25519 Pairing)
CREATE TABLE IF NOT EXISTS contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  fingerprint_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, contact_user_id)
);

-- 6. Tamper-Evident Audit Events
CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID REFERENCES transfers(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'created', 'revealed', 'downloaded', 'failed_pin', 'burned_manual', 'burned_auto', 'expired_purged'
  )),
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_transfer ON audit_events(transfer_id, created_at DESC);

-- 7. Authenticated Sessions (Opaque HttpOnly cookies stored as SHA-256 hashes)
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 8. Single-Use WebAuthn Passkey Challenges
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);

-- 9. Single-Use Zero-Knowledge Recovery Proof Challenges
CREATE TABLE IF NOT EXISTS recovery_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expected_proof_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recovery_challenges_expires ON recovery_challenges(expires_at);

-- 10. Sliding-Window Rate Limiting (Keyed by salted ip_hash or user_id; never raw IPs)
CREATE TABLE IF NOT EXISTS rate_limits (
  id BIGSERIAL PRIMARY KEY,
  bucket_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_bucket_created
  ON rate_limits(bucket_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires
  ON rate_limits(expires_at);

-- 11. Transfer Reveal OTPs (Argon2id-hashed 6-digit verification codes for Split-Key Email delivery)
CREATE TABLE IF NOT EXISTS transfer_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transfer_otps_transfer
  ON transfer_otps(transfer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfer_otps_expires
  ON transfer_otps(expires_at);
