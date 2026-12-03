-- Legal Pass: Record explicit Terms/AUP/Privacy clickwrap acceptance on signup

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT;
