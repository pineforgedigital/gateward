-- 0050: Customizable automatic single-use signup access codes locked to user ID.
-- Idempotent migration. Starts turned OFF by default (`signup_auto_code_enabled = FALSE`).

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_tier TEXT NOT NULL DEFAULT 'pro';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'system_settings'::regclass
      AND conname = 'system_settings_signup_auto_code_tier_check'
  ) THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_signup_auto_code_tier_check
      CHECK (signup_auto_code_tier IN ('pro', 'team'));
  END IF;
END $$;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_duration_days INTEGER NOT NULL DEFAULT 7;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'system_settings'::regclass
      AND conname = 'system_settings_signup_auto_code_duration_days_check'
  ) THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_signup_auto_code_duration_days_check
      CHECK (signup_auto_code_duration_days BETWEEN 1 AND 365);
  END IF;
END $$;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_prefix TEXT NOT NULL DEFAULT 'BETA';

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_audience TEXT NOT NULL DEFAULT 'beta_only';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'system_settings'::regclass
      AND conname = 'system_settings_signup_auto_code_audience_check'
  ) THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_signup_auto_code_audience_check
      CHECK (signup_auto_code_audience IN ('beta_only', 'all_signups', 'allowed_domains'));
  END IF;
END $$;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_allowed_domains TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_claim_window_days INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'system_settings'::regclass
      AND conname = 'system_settings_signup_auto_code_claim_window_days_check'
  ) THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_signup_auto_code_claim_window_days_check
      CHECK (
        signup_auto_code_claim_window_days IS NULL
        OR (signup_auto_code_claim_window_days BETWEEN 1 AND 365)
      );
  END IF;
END $$;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_max_issued INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'system_settings'::regclass
      AND conname = 'system_settings_signup_auto_code_max_issued_check'
  ) THEN
    ALTER TABLE system_settings
      ADD CONSTRAINT system_settings_signup_auto_code_max_issued_check
      CHECK (
        signup_auto_code_max_issued IS NULL
        OR (signup_auto_code_max_issued BETWEEN 1 AND 100000)
      );
  END IF;
END $$;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS signup_auto_code_skip_org_invites BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE operator_access_codes
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'operator_access_codes'::regclass
      AND conname = 'operator_access_codes_source_check'
  ) THEN
    ALTER TABLE operator_access_codes
      ADD CONSTRAINT operator_access_codes_source_check
      CHECK (source IN ('manual', 'signup_auto'));
  END IF;
END $$;

ALTER TABLE operator_access_codes
  ADD COLUMN IF NOT EXISTS assigned_user_id UUID REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_operator_access_codes_assigned_user
  ON operator_access_codes(assigned_user_id, created_at DESC)
  WHERE assigned_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_operator_access_codes_source
  ON operator_access_codes(source, created_at DESC);
