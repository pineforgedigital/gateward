-- Gateward Sentinel: Beta Feedback Inbox & Partner/Trial Access Codes
-- Idempotent migration synchronized with src/lib/db/schema.sql

CREATE TABLE IF NOT EXISTS beta_feedback_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (
    category IN ('bug', 'feature', 'ux', 'general')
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
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operator_access_codes_active
  ON operator_access_codes(created_at DESC)
  WHERE revoked_at IS NULL;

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
