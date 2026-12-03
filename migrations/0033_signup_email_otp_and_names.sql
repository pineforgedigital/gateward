-- Section 1: 3-Step Email-OTP-First Signup & User Profile Names

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS first_name TEXT;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_name TEXT;

CREATE TABLE IF NOT EXISTS signup_email_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  verification_token_hash TEXT UNIQUE,
  token_expires_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_signup_email_otps_email_created
  ON signup_email_otps(email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_signup_email_otps_prune
  ON signup_email_otps(expires_at ASC);
