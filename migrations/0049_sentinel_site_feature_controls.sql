-- 0049: Sentinel site feature toggles and early access request feedback category.
-- Idempotent migration.

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS beta_feedback_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS access_codes_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS early_access_requests_enabled BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'beta_feedback_submissions'
  ) THEN
    ALTER TABLE beta_feedback_submissions
      DROP CONSTRAINT IF EXISTS beta_feedback_submissions_category_check;

    ALTER TABLE beta_feedback_submissions
      ADD CONSTRAINT beta_feedback_submissions_category_check
      CHECK (category IN ('bug', 'feature', 'ux', 'general', 'early_access'));
  END IF;
END $$;
