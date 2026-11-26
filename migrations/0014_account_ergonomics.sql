-- M13.5: Account Ergonomics, 3-Tier Password Recovery & Lifecycle Controls

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS vault_auto_lock_minutes INT NOT NULL DEFAULT 60
    CHECK (vault_auto_lock_minutes IN (0, 15, 60)),
  ADD COLUMN IF NOT EXISTS notify_on_transfer_viewed BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS notify_on_dropbox_submission BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS notify_on_room_item BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS onboarding_dismissed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS emergency_kit_saved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recovery_key_rotated_at TIMESTAMPTZ;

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
        'room.burned'
      )
    );
END $$;
