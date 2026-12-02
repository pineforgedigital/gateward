-- Phase 1 Operator Admin Console: User Suspension, Plan Overrides, System Settings & Audit Expansion

-- 1. Extend users with suspension and plan override columns
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS plan_override_tier TEXT,
  ADD COLUMN IF NOT EXISTS plan_override_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS plan_override_note TEXT;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'users'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%plan_override_tier%'
  LOOP
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;

  ALTER TABLE users
    ADD CONSTRAINT users_plan_override_tier_check CHECK (
      plan_override_tier IS NULL OR plan_override_tier IN ('free', 'pro', 'team')
    );
END $$;

CREATE INDEX IF NOT EXISTS idx_users_suspended_at
  ON users(suspended_at)
  WHERE suspended_at IS NOT NULL;

-- 2. Singleton system_settings table for site-wide kill switches & announcement banner
CREATE TABLE IF NOT EXISTS system_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  maintenance_message TEXT,
  signups_paused BOOLEAN NOT NULL DEFAULT FALSE,
  guest_uploads_paused BOOLEAN NOT NULL DEFAULT FALSE,
  announcement_banner TEXT,
  announcement_level TEXT NOT NULL DEFAULT 'info' CHECK (
    announcement_level IN ('info', 'warning', 'critical')
  ),
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. Expand governance_audit_events event_type check constraint with Phase 1 operator admin actions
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
    EXECUTE format('ALTER TABLE governance_audit_events DROP CONSTRAINT IF EXISTS %I', constraint_name);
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
        'dropbox.chase_updated',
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
        'compliance.pack_exported',
        'operator.report_triaged',
        'operator.resource_takedown',
        'operator.user_verified',
        'operator.user_suspended',
        'operator.user_unsuspended',
        'operator.user_sessions_revoked',
        'operator.user_plan_overridden',
        'operator.user_deleted',
        'operator.settings_updated'
      )
    );
END $$;
