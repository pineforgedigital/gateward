-- 0048: Beta signup tracking, feedback lookup indexes, and Sentinel pricing display toggles.
-- Idempotent migration. Intentionally does NOT backfill existing users as beta signups.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS signed_up_during_beta BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_users_signed_up_during_beta
  ON users(created_at DESC)
  WHERE signed_up_during_beta = TRUE;

CREATE INDEX IF NOT EXISTS idx_beta_feedback_user_id
  ON beta_feedback_submissions(user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_beta_feedback_reply_email_lower
  ON beta_feedback_submissions(LOWER(reply_email))
  WHERE reply_email IS NOT NULL;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS show_public_pricing BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS show_billing_interval_toggle BOOLEAN NOT NULL DEFAULT FALSE;
