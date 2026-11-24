-- Gateward Enterprise Governance Migration (M8)
-- Adds org security policies, separate SHA-256 governance audit chain, and session lifecycle metadata.

CREATE TABLE IF NOT EXISTS org_policies (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  require_pin BOOLEAN NOT NULL DEFAULT FALSE,
  require_split_key_email BOOLEAN NOT NULL DEFAULT FALSE,
  force_burn_after_view BOOLEAN NOT NULL DEFAULT FALSE,
  max_ttl_seconds INT CHECK (
    max_ttl_seconds IS NULL OR (max_ttl_seconds >= 300 AND max_ttl_seconds <= 604800)
  ),
  allowed_recipient_domains TEXT[] NOT NULL DEFAULT '{}',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS governance_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGSERIAL NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'org')),
  scope_id UUID NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (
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
      'password.changed'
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

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS user_agent_family TEXT;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS ip_hash_prefix TEXT;

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
