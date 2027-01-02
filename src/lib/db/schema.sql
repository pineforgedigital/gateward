-- Gateward PostgreSQL 18 Schema
-- Source: docs/05-DATABASE-API.md
-- Zero-knowledge boundary: no plaintext filenames, secrets, decryption keys, or raw IP addresses.

-- 1. Users & Zero-Knowledge Account Keys
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  first_name TEXT,
  last_name TEXT,
  password_verifier_hash TEXT,               -- Argon2id hash of client-derived auth verifier (nullable for Passkey-only)
  kdf_salt BYTEA,                            -- 16-byte random salt for client-side PBKDF2
  public_key BYTEA NOT NULL,                 -- X25519 public key (32 bytes)
  encrypted_private_key BYTEA NOT NULL,      -- Primary wrapped X25519 private key (IV || ciphertext || tag)
  recovery_encrypted_private_key BYTEA NOT NULL, -- Recovery-key wrapped X25519 private key
  org_name TEXT,                             -- Optional B2B branding
  brand_logo_url TEXT,                       -- Optional B2B branding
  brand_accent_hex TEXT,                     -- Optional B2B branding (e.g., '#0F766E')
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'team')),
  plan_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  plan_override_tier TEXT CHECK (plan_override_tier IS NULL OR plan_override_tier IN ('free', 'pro', 'team')),
  plan_override_expires_at TIMESTAMPTZ,
  plan_override_note TEXT,
  suspended_at TIMESTAMPTZ,
  suspended_reason TEXT,
  billing_customer_id TEXT,
  billing_subscription_id TEXT,
  extra_team_seats INT NOT NULL DEFAULT 0 CHECK (extra_team_seats >= 0 AND extra_team_seats <= 250),
  vault_auto_lock_minutes INT NOT NULL DEFAULT 60 CHECK (vault_auto_lock_minutes IN (0, 15, 60)),
  email_verified_at TIMESTAMPTZ,
  notify_on_transfer_viewed BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_transfer_burned BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_dropbox_submission BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_attestation_completed BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_room_item BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_expiry_summary BOOLEAN NOT NULL DEFAULT TRUE,
  onboarding_dismissed_at TIMESTAMPTZ,
  tour_completed_at TIMESTAMPTZ,
  emergency_kit_saved_at TIMESTAMPTZ,
  recovery_key_rotated_at TIMESTAMPTZ,
  terms_accepted_at TIMESTAMPTZ,
  terms_version TEXT,
  signed_up_during_beta BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_created_at_desc
  ON users(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_signed_up_during_beta
  ON users(created_at DESC)
  WHERE signed_up_during_beta = TRUE;

-- 2. WebAuthn Passkeys
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,                       -- Base64URL WebAuthn Credential ID
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key BYTEA NOT NULL,                 -- COSE public key
  counter BIGINT NOT NULL DEFAULT 0,
  transports TEXT[],                         -- e.g., {'internal', 'hybrid'}
  prf_supported BOOLEAN NOT NULL DEFAULT FALSE,
  prf_salt BYTEA,                            -- 32-byte per-credential WebAuthn PRF salt
  prf_wrapped_vault_key BYTEA,               -- AES-256-GCM wrapped (0x01 || rawKek || privateKeyPkcs8)
  prf_enrolled_at TIMESTAMPTZ,
  label TEXT,                                -- e.g., "HP OmniBook" or "Pixel 10 Pro"
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_passkeys_user_id
  ON passkeys(user_id);

-- 3. Organizations & Zero-Knowledge Teams
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brand_logo_url TEXT,
  brand_accent_hex TEXT,
  portal_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  portal_slug TEXT CONSTRAINT organizations_portal_slug_format_check CHECK (
    portal_slug IS NULL OR (
      char_length(portal_slug) >= 3
      AND char_length(portal_slug) <= 48
      AND portal_slug ~ '^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$'
    )
  ),
  portal_headline TEXT,
  portal_description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_organizations_owner ON organizations(owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_portal_slug
  ON organizations(portal_slug)
  WHERE portal_slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  joined_at TIMESTAMPTZ,
  UNIQUE (organization_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id, status);
CREATE INDEX IF NOT EXISTS idx_org_members_org ON organization_members(organization_id, status);

CREATE TABLE IF NOT EXISTS organization_email_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_email_invites_org_email_pending
  ON organization_email_invites(organization_id, email)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_org_email_invites_email_pending
  ON organization_email_invites(email)
  WHERE status = 'pending';

-- 4. Inbound Encrypted Dropboxes ("Request a File")
CREATE TABLE IF NOT EXISTS dropboxes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,                       -- Neutral label shown to uploader (e.g., "Q4 Tax Documents")
  max_size_bytes BIGINT NOT NULL DEFAULT 536870912, -- Default 512 MiB
  max_submissions INT NOT NULL DEFAULT 10,
  submission_count INT NOT NULL DEFAULT 0,
  intake_schema_json JSONB,                  -- Optional structured intake prompt definitions (max 10 fields)
  quorum_threshold INT CHECK (quorum_threshold IS NULL OR (quorum_threshold >= 2 AND quorum_threshold <= 10)),
  matter_id UUID,
  batch_id UUID,
  listed_on_portal BOOLEAN NOT NULL DEFAULT FALSE,
  allow_partial_submission BOOLEAN NOT NULL DEFAULT TRUE,
  rename_pattern TEXT,
  chase_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  chase_paused_at TIMESTAMPTZ,
  chase_cancelled_at TIMESTAMPTZ,
  reminder_email TEXT,
  reminder_offset_hours INT CHECK (reminder_offset_hours IS NULL OR reminder_offset_hours IN (48, 24, 6, 4)),
  reminder_sent_at TIMESTAMPTZ,
  reminder_scrubbed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'closed', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dropboxes_org
  ON dropboxes(organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_portal_listed
  ON dropboxes(organization_id, created_at DESC)
  WHERE listed_on_portal = TRUE AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_dropboxes_reminder_due
  ON dropboxes(expires_at ASC)
  WHERE reminder_email IS NOT NULL AND reminder_sent_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_owner_created
  ON dropboxes(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dropboxes_created_at_desc
  ON dropboxes(created_at DESC);

-- 4. Encrypted Transfers (Outbound Magic Links, Inbound Dropboxes & Verified Contact Drops)
CREATE TABLE IF NOT EXISTS transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID REFERENCES users(id) ON DELETE SET NULL,     -- NULL for accountless inbound dropbox uploads
  recipient_id UUID REFERENCES users(id) ON DELETE SET NULL,  -- Set for Inbound Dropboxes & Verified Contacts
  dropbox_id UUID REFERENCES dropboxes(id) ON DELETE SET NULL,
  checklist_slot_id UUID,
  matter_id UUID,
  batch_id UUID,
  organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outbound_link', 'inbound_dropbox', 'contact_drop')),
  encrypted_metadata BYTEA NOT NULL,         -- AES-256-GCM (IV || ciphertext || tag)
  ephemeral_public_key BYTEA,                -- X25519 ephPub (32 bytes; required for dropbox/contact drops)
  wrapped_mtk BYTEA,                         -- AES-256-GCM wrapped MTK (required for dropbox/contact drops)
  chunk_count INT NOT NULL CHECK (chunk_count >= 1),
  total_size_bytes BIGINT NOT NULL CHECK (total_size_bytes >= 0),
  burn_after_view BOOLEAN NOT NULL DEFAULT FALSE,
  max_downloads INT CHECK (max_downloads IS NULL OR (max_downloads >= 1 AND max_downloads <= 25)),
  download_count INT NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ,                  -- Optional embargoed/scheduled release timestamp (< expires_at)
  recipient_key_version INT,                 -- X25519 user_keys version targeted by asymmetric wraps
  storage_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL, -- Non-null when routed to org BYOS S3/R2
  pin_salt BYTEA,                            -- 16-byte salt if 2FA PIN enabled
  pin_verifier_hash TEXT,                    -- Argon2id hash of client-derived pinAuthVerifier
  failed_pin_attempts INT NOT NULL DEFAULT 0,
  delivery_mode TEXT NOT NULL DEFAULT 'magic_link' CHECK (delivery_mode IN ('magic_link', 'split_key_email')),
  server_key_share BYTEA,                    -- 32-byte KeyB for Split-Key Email delivery (NULL on burn/expiry)
  recipient_email_hash TEXT,                 -- Transfer-scoped salted HMAC-SHA-256 of normalized recipient email
  email_sent_at TIMESTAMPTZ,                 -- Prevents duplicate Split-Key handoff emails
  encrypted_sender_label BYTEA,              -- Optional KEK-encrypted private label/note/tags (AES-256-GCM)
  require_attestation BOOLEAN NOT NULL DEFAULT FALSE,
  required_attestation_count INT NOT NULL DEFAULT 1 CHECK (
    required_attestation_count >= 1 AND required_attestation_count <= 5
  ),
  watermark_preview BOOLEAN NOT NULL DEFAULT FALSE,
  require_fence_view BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_email TEXT,
  reminder_offset_hours INT CHECK (reminder_offset_hours IS NULL OR reminder_offset_hours IN (6, 24)),
  reminder_sent_at TIMESTAMPTZ,
  reminder_scrubbed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'expired', 'burned')),
  expires_at TIMESTAMPTZ NOT NULL,           -- Default: NOW() + 24h; Hard cap: NOW() + 30 days (Pro/Team)
  burn_grace_until TIMESTAMPTZ,              -- Grace window protecting active multi-GiB Burn-After-View streams
  storage_purged_at TIMESTAMPTZ,             -- Set once MinIO/R2 chunks are confirmed deleted
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transfer_chunks (
  transfer_id UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL CHECK (chunk_index >= 0),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  etag TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (transfer_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_transfers_sender ON transfers(sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_recipient ON transfers(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_dropbox ON transfers(dropbox_id) WHERE dropbox_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transfers_created_at_desc ON transfers(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_organization ON transfers(organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_transfers_reaper ON transfers(status, expires_at) WHERE storage_purged_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_transfers_reminder_due ON transfers(expires_at ASC) WHERE reminder_email IS NOT NULL AND reminder_sent_at IS NULL;

-- Per-Member X25519-Wrapped MTKs or Shamir Quorum Shares for Team Dropbox Submissions
CREATE TABLE IF NOT EXISTS transfer_key_envelopes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ephemeral_public_key BYTEA NOT NULL,
  wrapped_mtk BYTEA NOT NULL,
  share_index SMALLINT CHECK (share_index IS NULL OR (share_index >= 1 AND share_index <= 10)),
  recipient_key_version INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (transfer_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_transfer_key_envelopes_user
  ON transfer_key_envelopes(user_id, transfer_id);

-- M-of-N Zero-Knowledge Quorum Decrypt Ceremonies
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

CREATE INDEX IF NOT EXISTS idx_quorum_ceremonies_expires
  ON quorum_ceremonies(expires_at);

CREATE TABLE IF NOT EXISTS quorum_ceremony_approvals (
  ceremony_id UUID NOT NULL REFERENCES quorum_ceremonies(id) ON DELETE CASCADE,
  approver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ephemeral_public_key BYTEA NOT NULL,
  rewrapped_share BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (ceremony_id, approver_user_id)
);

-- Encrypted One-Shot Recipient Acknowledgements (X25519 + HKDF-SHA-256 + AES-256-GCM)
CREATE TABLE IF NOT EXISTS transfer_acknowledgements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL UNIQUE REFERENCES transfers(id) ON DELETE CASCADE,
  ephemeral_public_key BYTEA NOT NULL,
  encrypted_ack BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Signed Ed25519 Transfer Attestations (`gateward-attestation-v1`)
CREATE TABLE IF NOT EXISTS transfer_attestations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  attestation_step INT NOT NULL DEFAULT 1 CHECK (
    attestation_step >= 1 AND attestation_step <= 5
  ),
  previous_attestation_hash CHAR(64),
  payload_sha256_hex CHAR(64) NOT NULL,
  statement_text TEXT NOT NULL,
  signer_label TEXT,
  signature_sha256_hex CHAR(64),
  signature_mode TEXT CHECK (signature_mode IS NULL OR signature_mode IN ('drawn', 'typed')),
  signature_ephemeral_public_key BYTEA,
  encrypted_signature BYTEA,
  attested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  receipt_json JSONB NOT NULL,
  signature_b64u TEXT NOT NULL,
  key_id TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT transfer_attestations_transfer_id_step_key UNIQUE (transfer_id, attestation_step)
);

CREATE INDEX IF NOT EXISTS idx_transfer_attestations_transfer_step
  ON transfer_attestations(transfer_id, attestation_step ASC);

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

-- 6. Tamper-Evident Hash-Chained Audit Events
CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGSERIAL NOT NULL,
  chain_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  -- Immutable UUID snapshots (never ON DELETE SET NULL, preserving transfer SHA-256 chain integrity)
  transfer_id UUID,
  actor_user_id UUID,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'created', 'revealed', 'downloaded', 'failed_pin', 'burned_manual', 'burned_auto', 'expired_purged', 'attested'
  )),
  ip_hash TEXT NOT NULL,                     -- HMAC-SHA-256(ip, rotating_pepper) — never raw IP
  prev_event_hash TEXT NOT NULL,             -- GENESIS ('0' * 64) or previous event_hash in chain_user_id chain
  event_hash TEXT NOT NULL,                  -- Lowercase SHA-256 hex digest of canonical event payload
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_transfer ON audit_events(transfer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_chain_user_seq ON audit_events(chain_user_id, seq ASC);

-- 7. Authenticated Sessions (Opaque HttpOnly cookies stored as SHA-256 hashes)
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent_family TEXT,
  ip_hash_prefix TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  operator_step_up_until TIMESTAMPTZ,
  operator_unlocked_until TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expires ON sessions(user_id, expires_at);

-- 8. Single-Use WebAuthn Passkey Challenges
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('register', 'login', 'operator_unlock', 'operator_step_up')),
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

-- 12. Scoped Developer API Keys (SHA-256 hashed tokens)
CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL CHECK (cardinality(scopes) >= 1),
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user
  ON api_keys(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_api_keys_org
  ON api_keys(organization_id)
  WHERE organization_id IS NOT NULL;

-- 13. Signed Webhook Subscriptions (AES-256-GCM encrypted signing secrets)
CREATE TABLE IF NOT EXISTS webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  events TEXT[] NOT NULL CHECK (cardinality(events) >= 1),
  secret_ciphertext BYTEA NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disabled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_webhooks_user
  ON webhooks(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_webhooks_active_owner
  ON webhooks(user_id, organization_id)
  WHERE active = TRUE;

-- 14. Webhook Delivery Outbox Queue
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id UUID NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed', 'dead_letter')),
  attempt_count INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_status_code INT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due
  ON webhook_deliveries(next_attempt_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook
  ON webhook_deliveries(webhook_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_prune
  ON webhook_deliveries(created_at ASC)
  WHERE status IN ('delivered', 'dead_letter');

-- 15. Organization Security Policies
CREATE TABLE IF NOT EXISTS org_policies (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  require_pin BOOLEAN NOT NULL DEFAULT FALSE,
  require_split_key_email BOOLEAN NOT NULL DEFAULT FALSE,
  force_burn_after_view BOOLEAN NOT NULL DEFAULT FALSE,
  enforce_watermark_preview BOOLEAN NOT NULL DEFAULT FALSE,
  require_member_mfa BOOLEAN NOT NULL DEFAULT FALSE,
  max_ttl_seconds INT CHECK (
    max_ttl_seconds IS NULL OR (max_ttl_seconds >= 300 AND max_ttl_seconds <= 2592000)
  ),
  allowed_recipient_domains TEXT[] NOT NULL DEFAULT '{}',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. Hash-Chained Security & Governance Audit Log
CREATE TABLE IF NOT EXISTS governance_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGSERIAL NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'org')),
  scope_id UUID NOT NULL,
  -- Immutable UUID snapshot (never ON DELETE SET NULL, preserving org/user SHA-256 chain integrity)
  actor_user_id UUID,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'member.invited',
      'member.accepted',
      'member.joined',
      'member.invite_revoked',
      'member.revoked',
      'member.role_changed',
      'policy.updated',
      'apikey.created',
      'apikey.revoked',
      'webhook.created',
      'webhook.deleted',
      'transfer.settings_updated',
      'dropbox.closed',
      'dropbox.paused',
      'dropbox.resumed',
      'dropbox.cloned',
      'dropbox.slot_reviewed',
      'dropbox.chase_updated',
      'session.revoked',
      'password.changed',
      'password.reset_email',
      'recovery_key.rotated',
      'email.changed',
      'account.profile_updated',
      'account.metadata_exported',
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
      'room.uploads_paused',
      'room.uploads_resumed',
      'room.pin_rotated',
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
      'operator.sessions_revoked_global',
      'operator.user_totp_reset',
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
      'operator.org_portal_toggled',
      'operator.blocklist_added',
      'operator.blocklist_revoked',
      'operator.audit_verified',
      'operator.audit_exported',
      'operator.step_up_verified',
      'operator.step_up_failed',
      'operator.console_unlocked',
      'operator.unlock_failed',
      'operator.console_locked',
      'operator.maintenance_scheduled',
      'operator.maintenance_cancelled',
      'operator.sandbox_updated',
      'operator.sandbox_exited',
      'operator.sandbox_published'
    )
  ),
  target_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash TEXT NOT NULL,
  prev_event_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_governance_audit_scope_seq
  ON governance_audit_events(scope_type, scope_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_governance_audit_event_type_seq
  ON governance_audit_events(event_type, seq DESC);

-- 17. Versioned X25519 Identity Keys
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

-- 18. Organization Envelope-Encrypted BYOS S3/R2 Storage Configs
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

-- 19. Unified Postgres SKIP LOCKED Background Job Queue
CREATE TABLE IF NOT EXISTS background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1 AND max_attempts <= 20),
  run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_due
  ON background_jobs(status, run_at ASC);

CREATE INDEX IF NOT EXISTS idx_background_jobs_pending
  ON background_jobs(run_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE UNIQUE INDEX IF NOT EXISTS idx_background_jobs_periodic_unique
  ON background_jobs(job_type)
  WHERE status IN ('pending', 'running', 'failed')
    AND job_type IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep');

CREATE INDEX IF NOT EXISTS idx_background_jobs_completed_prune
  ON background_jobs(completed_at ASC)
  WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS idx_background_jobs_running_lock
  ON background_jobs(locked_at)
  WHERE status = 'running';

-- 20. Billing Webhook Idempotency Log
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_processed
  ON billing_webhook_events(processed_at ASC);

CREATE INDEX IF NOT EXISTS idx_users_billing_customer
  ON users(billing_customer_id)
  WHERE billing_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_billing_subscription
  ON users(billing_subscription_id)
  WHERE billing_subscription_id IS NOT NULL;

-- 21. Multi-Tenant Organization Custom Domains
CREATE TABLE IF NOT EXISTS org_custom_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  hostname TEXT NOT NULL UNIQUE,
  verification_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified')),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_org_custom_domains_org
  ON org_custom_domains(organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_custom_domains_verified_host
  ON org_custom_domains(hostname)
  WHERE status = 'verified';

-- 22. Single-Use Web Crypto Proof-of-Work Nonces
CREATE TABLE IF NOT EXISTS pow_consumed_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pow_consumed_nonces_expires
  ON pow_consumed_nonces(expires_at);

-- 23. Ephemeral Bi-Directional Client Exchange Rooms
CREATE TABLE IF NOT EXISTS exchange_rooms (
  id UUID PRIMARY KEY,
  creator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  storage_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  matter_id UUID,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'burned', 'expired')),
  guest_uploads_paused BOOLEAN NOT NULL DEFAULT FALSE,
  encrypted_room_meta BYTEA NOT NULL,
  access_verifier_hash TEXT NOT NULL,
  pin_required BOOLEAN NOT NULL DEFAULT FALSE,
  pin_salt BYTEA,
  pin_verifier_hash TEXT,
  pin_key_mode TEXT NOT NULL DEFAULT 'legacy_ikm' CHECK (pin_key_mode IN ('legacy_ikm', 'wrapped_ikm', 'gate_only')),
  wrapped_content_pin_key BYTEA,
  token_epoch INT NOT NULL DEFAULT 1 CHECK (token_epoch >= 1),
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
  ON exchange_rooms(creator_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_org
  ON exchange_rooms(organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_reaper
  ON exchange_rooms(status, expires_at)
  WHERE storage_purged_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_storage_org
  ON exchange_rooms(storage_org_id)
  WHERE storage_org_id IS NOT NULL AND storage_purged_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_created_at_desc
  ON exchange_rooms(created_at DESC);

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
  ON room_items(room_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_room_items_pending_created
  ON room_items(created_at)
  WHERE status = 'pending';

-- 24. M13.5 Account Lifecycle Tokens (30-min single-use hashed tokens)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
  ON password_reset_tokens(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires
  ON password_reset_tokens(expires_at);

CREATE TABLE IF NOT EXISTS email_change_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  new_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_change_tokens_user
  ON email_change_tokens(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_change_tokens_expires
  ON email_change_tokens(expires_at);

-- 24b. Single-Use Signup Email Verification OTPs (Section 1: 3-Step Email-OTP-First Signup)
CREATE TABLE IF NOT EXISTS signup_email_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  code_hash TEXT NOT NULL,                   -- Argon2id hash of 6-digit numeric OTP
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
  expires_at TIMESTAMPTZ NOT NULL,           -- 10-minute OTP TTL
  verified_at TIMESTAMPTZ,
  verification_token_hash TEXT UNIQUE,       -- SHA-256 hex digest of single-use signup_verification_token
  token_expires_at TIMESTAMPTZ,              -- 15-minute TTL for Step 3 completion
  consumed_at TIMESTAMPTZ,
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_signup_email_otps_email_created
  ON signup_email_otps(email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_signup_email_otps_prune
  ON signup_email_otps(expires_at ASC);

-- 25. M14 Zero-Knowledge Client Matters & Reusable Request Templates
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
    default_ttl_seconds >= 3600 AND default_ttl_seconds <= 2592000
  ),
  require_pin BOOLEAN NOT NULL DEFAULT FALSE,
  burn_after_view BOOLEAN NOT NULL DEFAULT FALSE,
  require_attestation BOOLEAN NOT NULL DEFAULT FALSE,
  required_attestation_count INT NOT NULL DEFAULT 1 CHECK (
    required_attestation_count >= 1 AND required_attestation_count <= 5
  ),
  watermark_preview BOOLEAN NOT NULL DEFAULT FALSE,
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
  checklist_slots_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_request_templates_creator
  ON request_templates(creator_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_request_templates_org
  ON request_templates(organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_matter
  ON transfers(matter_id, created_at DESC)
  WHERE matter_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_matter
  ON dropboxes(matter_id, created_at DESC)
  WHERE matter_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_matter
  ON exchange_rooms(matter_id, created_at DESC)
  WHERE matter_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS room_item_chunks (
  item_id UUID NOT NULL REFERENCES room_items(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL CHECK (chunk_index >= 0),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  etag TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (item_id, chunk_index)
);

-- 26. M16 Bulk Client Dispatch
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

CREATE INDEX IF NOT EXISTS idx_transfers_batch_id
  ON transfers(batch_id, created_at ASC)
  WHERE batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_batch_id
  ON dropboxes(batch_id, created_at ASC)
  WHERE batch_id IS NOT NULL;

-- 27. M17 & M22 Smart Client Intake Checklist Slots & Auto-Chase Schedules
CREATE TABLE IF NOT EXISTS dropbox_checklist_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dropbox_id UUID NOT NULL REFERENCES dropboxes(id) ON DELETE CASCADE,
  slot_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  instructions TEXT,
  accepted_extensions TEXT[] NOT NULL DEFAULT '{}',
  strict_extensions BOOLEAN NOT NULL DEFAULT FALSE,
  rename_pattern TEXT,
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

CREATE INDEX IF NOT EXISTS idx_dropbox_checklist_slots_dropbox_order
  ON dropbox_checklist_slots(dropbox_id, sort_order ASC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'transfers'::regclass
      AND conname = 'transfers_checklist_slot_id_fkey'
  ) THEN
    ALTER TABLE transfers
      ADD CONSTRAINT transfers_checklist_slot_id_fkey
      FOREIGN KEY (checklist_slot_id) REFERENCES dropbox_checklist_slots(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'transfers'::regclass
      AND conname = 'transfers_matter_id_fkey'
  ) THEN
    ALTER TABLE transfers
      ADD CONSTRAINT transfers_matter_id_fkey
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'dropboxes'::regclass
      AND conname = 'dropboxes_matter_id_fkey'
  ) THEN
    ALTER TABLE dropboxes
      ADD CONSTRAINT dropboxes_matter_id_fkey
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'exchange_rooms'::regclass
      AND conname = 'exchange_rooms_matter_id_fkey'
  ) THEN
    ALTER TABLE exchange_rooms
      ADD CONSTRAINT exchange_rooms_matter_id_fkey
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'transfers'::regclass
      AND conname = 'transfers_batch_id_fkey'
  ) THEN
    ALTER TABLE transfers
      ADD CONSTRAINT transfers_batch_id_fkey
      FOREIGN KEY (batch_id) REFERENCES dispatch_batches(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'dropboxes'::regclass
      AND conname = 'dropboxes_batch_id_fkey'
  ) THEN
    ALTER TABLE dropboxes
      ADD CONSTRAINT dropboxes_batch_id_fkey
      FOREIGN KEY (batch_id) REFERENCES dispatch_batches(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_transfers_checklist_slot_id
  ON transfers(checklist_slot_id)
  WHERE checklist_slot_id IS NOT NULL;

-- 28. M26 Zero-Knowledge Public Abuse Reports (Strict Zero-Oracle: no FK on target_id)
CREATE TABLE IF NOT EXISTS abuse_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('transfer', 'dropbox', 'room')),
  target_id UUID NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN ('phishing', 'malware', 'harassment', 'illegal_content', 'spam', 'other')
  ),
  reason TEXT NOT NULL,
  reporter_ip_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  resolution_note TEXT,
  reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_abuse_reports_status_created
  ON abuse_reports(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_abuse_reports_target
  ON abuse_reports(target_kind, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_abuse_reports_target_reporter_created
  ON abuse_reports(target_id, reporter_ip_hash, created_at DESC);

-- 29. Operator Admin Controls (User suspension index & singleton system_settings)
CREATE INDEX IF NOT EXISTS idx_users_suspended_at
  ON users(suspended_at)
  WHERE suspended_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS system_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_scope TEXT NOT NULL DEFAULT 'full' CHECK (
    maintenance_scope IN ('full', 'read_only', 'workspace_only')
  ),
  maintenance_message TEXT,
  maintenance_starts_at TIMESTAMPTZ,
  maintenance_ends_at TIMESTAMPTZ,
  maintenance_auto_end BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_warning_seconds INTEGER NOT NULL DEFAULT 300 CHECK (
    maintenance_warning_seconds BETWEEN 0 AND 3600
  ),
  maintenance_revoke_sessions BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_sessions_revoked_at TIMESTAMPTZ,
  signups_paused BOOLEAN NOT NULL DEFAULT FALSE,
  guest_uploads_paused BOOLEAN NOT NULL DEFAULT FALSE,
  workspace_writes_paused BOOLEAN NOT NULL DEFAULT FALSE,
  api_keys_paused BOOLEAN NOT NULL DEFAULT FALSE,
  non_critical_emails_paused BOOLEAN NOT NULL DEFAULT FALSE,
  pow_strict_mode BOOLEAN NOT NULL DEFAULT FALSE,
  show_public_pricing BOOLEAN NOT NULL DEFAULT FALSE,
  show_billing_interval_toggle BOOLEAN NOT NULL DEFAULT FALSE,
  beta_feedback_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  access_codes_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  early_access_requests_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  signup_auto_code_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  signup_auto_code_tier TEXT NOT NULL DEFAULT 'pro' CHECK (
    signup_auto_code_tier IN ('pro', 'team')
  ),
  signup_auto_code_duration_days INTEGER NOT NULL DEFAULT 7 CHECK (
    signup_auto_code_duration_days BETWEEN 1 AND 365
  ),
  signup_auto_code_prefix TEXT NOT NULL DEFAULT 'BETA',
  signup_auto_code_audience TEXT NOT NULL DEFAULT 'beta_only' CHECK (
    signup_auto_code_audience IN ('beta_only', 'all_signups', 'allowed_domains')
  ),
  signup_auto_code_allowed_domains TEXT[] NOT NULL DEFAULT '{}',
  signup_auto_code_claim_window_days INTEGER CHECK (
    signup_auto_code_claim_window_days IS NULL
    OR (signup_auto_code_claim_window_days BETWEEN 1 AND 365)
  ),
  signup_auto_code_max_issued INTEGER CHECK (
    signup_auto_code_max_issued IS NULL
    OR (signup_auto_code_max_issued BETWEEN 1 AND 100000)
  ),
  signup_auto_code_skip_org_invites BOOLEAN NOT NULL DEFAULT TRUE,
  announcement_banner TEXT,
  announcement_level TEXT NOT NULL DEFAULT 'info' CHECK (
    announcement_level IN ('info', 'warning', 'critical')
  ),
  announcement_audience TEXT NOT NULL DEFAULT 'all' CHECK (
    announcement_audience IN ('all', 'public', 'workspace', 'status_only')
  ),
  announcement_cta_label TEXT,
  announcement_cta_href TEXT,
  announcement_expires_at TIMESTAMPTZ,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 30. Operator Blocklist (salted IP hashes and normalized lowercase email domains)
CREATE TABLE IF NOT EXISTS operator_blocklist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('ip_hash', 'email_domain')),
  value TEXT NOT NULL,
  value_display TEXT NOT NULL,
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_operator_blocklist_active_unique
  ON operator_blocklist(kind, value)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_operator_blocklist_active_lookup
  ON operator_blocklist(kind, expires_at)
  WHERE revoked_at IS NULL;

-- 31. Private Operator Sandbox Preview Sessions
CREATE TABLE IF NOT EXISTS operator_sandbox_sessions (
  session_id UUID PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  operator_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  preview_plan_tier TEXT CHECK (
    preview_plan_tier IS NULL OR preview_plan_tier IN ('free', 'pro', 'team')
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operator_sandbox_sessions_expires
  ON operator_sandbox_sessions(expires_at);

-- 32. TOTP Authenticator App MFA, Single-Use Backup Codes & Login Challenges
CREATE TABLE IF NOT EXISTS user_totp_mfa (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_ciphertext BYTEA NOT NULL,
  enabled_at TIMESTAMPTZ,
  last_used_step BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_totp_backup_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_totp_backup_codes_user_unused
  ON user_totp_backup_codes(user_id)
  WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS mfa_login_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mfa_login_challenges_expires
  ON mfa_login_challenges(expires_at);

-- Gateward Sentinel Data Foundation (0037_sentinel_data_foundation.sql)

CREATE TABLE IF NOT EXISTS sentinel_rule_configs (
  rule_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  domain TEXT NOT NULL CHECK (domain IN ('auth', 'transfer', 'abuse', 'quota', 'network')),
  mode TEXT NOT NULL DEFAULT 'shadow' CHECK (mode IN ('off', 'shadow', 'enforce')),
  weight INTEGER NOT NULL DEFAULT 10 CHECK (weight >= 0 AND weight <= 1000),
  window_minutes SMALLINT NOT NULL DEFAULT 60 CHECK (window_minutes IN (5, 15, 30, 60, 1440)),
  threshold_count INTEGER NOT NULL DEFAULT 10 CHECK (threshold_count >= 1),
  containment_action TEXT NOT NULL CHECK (
    containment_action IN (
      'pow_step_up',
      'rate_limit_tighten',
      'upload_cooldown',
      'link_creation_pause',
      'guest_access_throttle'
    )
  ),
  containment_ttl_minutes INTEGER NOT NULL DEFAULT 30 CHECK (
    containment_ttl_minutes >= 5 AND containment_ttl_minutes <= 1440
  ),
  cooldown_minutes INTEGER NOT NULL DEFAULT 60 CHECK (
    cooldown_minutes >= 1 AND cooldown_minutes <= 1440
  ),
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO sentinel_rule_configs (
  rule_key,
  display_name,
  description,
  domain,
  mode,
  weight,
  window_minutes,
  threshold_count,
  containment_action,
  containment_ttl_minutes,
  cooldown_minutes
)
VALUES
  (
    'auth.credential_stuffing',
    'Credential stuffing burst',
    'Elevated failed sign-in attempts across accounts or IP hashes within a short window.',
    'auth',
    'shadow',
    40,
    15,
    12,
    'pow_step_up',
    30,
    60
  ),
  (
    'auth.mfa_bruteforce',
    'MFA verification brute-force',
    'Repeated invalid TOTP or recovery verification attempts against an account or IP hash.',
    'auth',
    'shadow',
    45,
    15,
    8,
    'rate_limit_tighten',
    30,
    60
  ),
  (
    'transfer.velocity_spike',
    'Transfer creation velocity spike',
    'Unusually rapid link creation volume relative to the account or cohort baseline.',
    'transfer',
    'shadow',
    40,
    60,
    40,
    'link_creation_pause',
    30,
    120
  ),
  (
    'transfer.pin_otp_probe',
    'Recipient PIN or OTP probing',
    'Repeated failed recipient unlock code or PIN verification probes on public delivery links.',
    'transfer',
    'shadow',
    40,
    15,
    15,
    'guest_access_throttle',
    30,
    60
  ),
  (
    'abuse.report_cluster',
    'Abuse report clustering',
    'Multiple independent metadata-only safety reports targeting related resources or senders.',
    'abuse',
    'shadow',
    50,
    60,
    5,
    'upload_cooldown',
    60,
    180
  ),
  (
    'network.pow_bypass_burst',
    'Proof-of-Work challenge failure burst',
    'Repeated missing, expired, or invalid Proof-of-Work headers on public endpoints.',
    'network',
    'shadow',
    40,
    15,
    10,
    'rate_limit_tighten',
    30,
    60
  ),
  (
    'quota.storage_burst',
    'Storage reservation burst',
    'Repeated quota boundary hits or oversized multipart upload reservation spikes.',
    'quota',
    'shadow',
    40,
    60,
    20,
    'upload_cooldown',
    30,
    120
  )
ON CONFLICT (rule_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS sentinel_telemetry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (
    severity IN ('info', 'low', 'medium', 'high', 'critical')
  ),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  ip_hash TEXT,
  route_key TEXT NOT NULL,
  status_code SMALLINT,
  weight_points INTEGER NOT NULL DEFAULT 0 CHECK (weight_points >= 0),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_created
  ON sentinel_telemetry_events(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_signal_created
  ON sentinel_telemetry_events(signal_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_actor_created
  ON sentinel_telemetry_events(actor_user_id, created_at DESC)
  WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_ip_created
  ON sentinel_telemetry_events(ip_hash, created_at DESC)
  WHERE ip_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS sentinel_telemetry_buckets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_start TIMESTAMPTZ NOT NULL,
  window_minutes SMALLINT NOT NULL CHECK (window_minutes IN (5, 15, 30, 60, 1440)),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'org', 'ip_hash', 'resource', 'global')),
  scope_key TEXT NOT NULL,
  signal_type TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  total_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  risk_points INTEGER NOT NULL DEFAULT 0 CHECK (risk_points >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bucket_start, window_minutes, scope_type, scope_key, signal_type)
);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_lookup
  ON sentinel_telemetry_buckets(scope_type, scope_key, signal_type, bucket_start DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_prune
  ON sentinel_telemetry_buckets(bucket_start);

CREATE TABLE IF NOT EXISTS sentinel_baselines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('cohort', 'user', 'org')),
  scope_key TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  window_minutes SMALLINT NOT NULL CHECK (window_minutes IN (5, 15, 30, 60, 1440)),
  plan_tier TEXT CHECK (plan_tier IS NULL OR plan_tier IN ('free', 'pro', 'team')),
  maturity_band TEXT CHECK (
    maturity_band IS NULL OR maturity_band IN ('new', 'warming', 'established')
  ),
  sample_count INTEGER NOT NULL DEFAULT 0 CHECK (sample_count >= 0),
  mean_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (mean_value >= 0),
  stddev_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (stddev_value >= 0),
  p95_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (p95_value >= 0),
  p99_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (p99_value >= 0),
  last_computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (scope_type, scope_key, metric_key, window_minutes)
);

CREATE INDEX IF NOT EXISTS idx_sentinel_baselines_scope_metric
  ON sentinel_baselines(scope_type, metric_key, window_minutes);

CREATE INDEX IF NOT EXISTS idx_sentinel_baselines_computed
  ON sentinel_baselines(last_computed_at);

CREATE TABLE IF NOT EXISTS sentinel_containments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'org', 'ip_hash', 'resource')),
  target_id TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (
    action_type IN (
      'pow_step_up',
      'rate_limit_tighten',
      'upload_cooldown',
      'link_creation_pause',
      'guest_access_throttle'
    )
  ),
  rule_key TEXT NOT NULL REFERENCES sentinel_rule_configs(rule_key) ON UPDATE CASCADE,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'expired', 'lifted')),
  risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score >= 0),
  reason_code TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  lifted_at TIMESTAMPTZ,
  lifted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  lift_reason TEXT,
  triage_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK (triage_status IN ('unreviewed', 'confirmed', 'false_positive')),
  triaged_at TIMESTAMPTZ,
  triaged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  triage_note TEXT,
  suppress_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > starts_at AND expires_at <= starts_at + INTERVAL '24 hours'),
  CHECK ((state = 'lifted') = (lifted_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_active_target
  ON sentinel_containments(target_type, target_id, action_type)
  WHERE state = 'active';

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_active_expires
  ON sentinel_containments(expires_at)
  WHERE state = 'active';

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_rule_created
  ON sentinel_containments(rule_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_fp_suppression
  ON sentinel_containments(target_type, target_id, rule_key, suppress_until DESC)
  WHERE triage_status = 'false_positive' AND suppress_until IS NOT NULL;

CREATE TABLE IF NOT EXISTS sentinel_alert_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'webhook', 'console')),
  severity TEXT NOT NULL CHECK (
    severity IN ('info', 'low', 'medium', 'high', 'critical')
  ),
  rule_key TEXT REFERENCES sentinel_rule_configs(rule_key) ON UPDATE CASCADE ON DELETE SET NULL,
  containment_id UUID REFERENCES sentinel_containments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'sent', 'suppressed', 'failed')
  ),
  cooldown_until TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sentinel_alert_outbox_pending
  ON sentinel_alert_outbox(next_attempt_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_sentinel_alert_outbox_dedupe_cooldown
  ON sentinel_alert_outbox(dedupe_key, cooldown_until DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_alert_outbox_created
  ON sentinel_alert_outbox(created_at DESC);

-- Hardening Indexes (0039_sentinel_hardening_indexes.sql)

CREATE UNIQUE INDEX IF NOT EXISTS idx_sentinel_containments_active_unique
  ON sentinel_containments(target_type, target_id, action_type, rule_key)
  WHERE state = 'active';

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_created
  ON sentinel_containments(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_window_lookup
  ON sentinel_telemetry_buckets(scope_type, scope_key, signal_type, window_minutes, bucket_start DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_scope_window
  ON sentinel_telemetry_buckets(scope_type, scope_key, window_minutes, bucket_start DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_user_60m
  ON sentinel_telemetry_buckets(bucket_start DESC)
  WHERE scope_type = 'user' AND window_minutes = 60;

CREATE INDEX IF NOT EXISTS idx_background_jobs_dead_letter_created
  ON background_jobs(created_at ASC)
  WHERE status = 'dead_letter';

CREATE INDEX IF NOT EXISTS idx_background_jobs_email_24h
  ON background_jobs(job_type, status, created_at DESC)
  WHERE job_type = 'email.send';

CREATE INDEX IF NOT EXISTS idx_webhooks_active_org
  ON webhooks(organization_id)
  WHERE active = TRUE AND organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status_created
  ON webhook_deliveries(status, created_at DESC)
  WHERE status IN ('pending', 'failed', 'dead_letter');

CREATE INDEX IF NOT EXISTS idx_transfers_active_size
  ON transfers(status) INCLUDE (total_size_bytes)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_transfers_server_key_share_present
  ON transfers(status, expires_at)
  WHERE server_key_share IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_reminder_email_present
  ON transfers(status, expires_at)
  WHERE reminder_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_reminder_email_present
  ON dropboxes(status, expires_at)
  WHERE reminder_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_consumed
  ON password_reset_tokens(consumed_at)
  WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_email_change_tokens_consumed
  ON email_change_tokens(consumed_at)
  WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_signup_email_otps_consumed
  ON signup_email_otps(consumed_at)
  WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mfa_login_challenges_consumed
  ON mfa_login_challenges(consumed_at)
  WHERE consumed_at IS NOT NULL;

-- Sentinel Beta Feedback Inbox & Access Codes (0046_sentinel_feedback_and_access_codes.sql)

CREATE TABLE IF NOT EXISTS beta_feedback_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (
    category IN ('bug', 'feature', 'ux', 'general', 'early_access')
  ),
  rating INTEGER CHECK (
    rating IS NULL OR (rating >= 1 AND rating <= 5)
  ),
  message TEXT NOT NULL,
  reply_email TEXT,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  plan_tier TEXT CHECK (
    plan_tier IS NULL OR plan_tier IN ('free', 'pro', 'team')
  ),
  page_path TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'reviewed', 'planned', 'shipped', 'archived')
  ),
  operator_note TEXT,
  reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_beta_feedback_status_created
  ON beta_feedback_submissions(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_beta_feedback_created
  ON beta_feedback_submissions(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_beta_feedback_user_id
  ON beta_feedback_submissions(user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_beta_feedback_reply_email_lower
  ON beta_feedback_submissions(LOWER(reply_email))
  WHERE reply_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS operator_access_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  plan_tier TEXT NOT NULL CHECK (plan_tier IN ('pro', 'team')),
  duration_days INTEGER NOT NULL CHECK (duration_days BETWEEN 1 AND 365),
  max_redemptions INTEGER NOT NULL DEFAULT 25 CHECK (
    max_redemptions BETWEEN 1 AND 10000
  ),
  redemption_count INTEGER NOT NULL DEFAULT 0 CHECK (redemption_count >= 0),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (
    source IN ('manual', 'signup_auto')
  ),
  assigned_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operator_access_codes_active
  ON operator_access_codes(created_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_operator_access_codes_assigned_user
  ON operator_access_codes(assigned_user_id, created_at DESC)
  WHERE assigned_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_operator_access_codes_source
  ON operator_access_codes(source, created_at DESC);

CREATE TABLE IF NOT EXISTS operator_access_code_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code_id UUID NOT NULL REFERENCES operator_access_codes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  granted_tier TEXT NOT NULL CHECK (granted_tier IN ('pro', 'team')),
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (code_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_operator_access_code_redemptions_user
  ON operator_access_code_redemptions(user_id, redeemed_at DESC);
