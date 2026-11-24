-- Gateward Migration v0003: SaaS Plan Tiers & Billing Adapter Columns
-- Adds plan_tier, plan_updated_at, and nullable Stripe-ready external IDs to users.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS plan_tier TEXT NOT NULL DEFAULT 'free';

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS plan_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS billing_customer_id TEXT;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS billing_subscription_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_plan_tier_check'
      AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_plan_tier_check
      CHECK (plan_tier IN ('free', 'pro', 'team'));
  END IF;
END
$$;
