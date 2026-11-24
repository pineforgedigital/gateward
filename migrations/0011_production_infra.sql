-- M11: Production Infrastructure
-- 1. Unified Postgres SKIP LOCKED Background Job Queue
-- 2. Stripe Billing Webhook Idempotency & User Billing Lookup Indexes
-- 3. Multi-Tenant Organization Custom Domains
-- 4. Governance Audit Event Type Extensions

-- 1. Unified Background Job Queue
CREATE TABLE IF NOT EXISTS background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1 AND max_attempts <= 20),
  run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_due
  ON background_jobs(status, run_at ASC);

CREATE INDEX IF NOT EXISTS idx_background_jobs_running_lock
  ON background_jobs(locked_at)
  WHERE status = 'running';

-- 2. Billing Webhook Idempotency & Lookup Indexes
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_billing_customer
  ON users(billing_customer_id)
  WHERE billing_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_billing_subscription
  ON users(billing_subscription_id)
  WHERE billing_subscription_id IS NOT NULL;

-- 3. Multi-Tenant Organization Custom Domains
CREATE TABLE IF NOT EXISTS org_custom_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  hostname TEXT NOT NULL UNIQUE,
  verification_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified')),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_org_custom_domains_org
  ON org_custom_domains(organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_custom_domains_verified_host
  ON org_custom_domains(hostname)
  WHERE status = 'verified';

-- 4. Governance Audit Events Check Constraint Extension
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
        'identity_key.rotated',
        'storage.updated',
        'storage.deleted',
        'quorum.approved',
        'domain.added',
        'domain.verified',
        'domain.deleted',
        'billing.plan_changed'
      )
    );
END $$;
