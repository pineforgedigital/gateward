-- Add tour_completed_at timestamp so new accounts complete the mandatory
-- essentials tour once before continuing or dismissing advanced tips.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS tour_completed_at TIMESTAMPTZ;
