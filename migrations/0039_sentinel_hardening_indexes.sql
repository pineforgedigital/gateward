-- Batch Hardening Migration 0039:
-- 1. Enforce single active containment per (target_type, target_id, action_type, rule_key)
--    to prevent TOCTOU duplicate containments and circuit-breaker bypasses.
-- 2. Allow 'resource' scope in sentinel_telemetry_buckets for per-resource abuse bucketing.
-- 3. Add missing performance & pruning indexes for Sentinel, Reaper, Webhooks, and Tokens.
-- 4. Recalibrate uncustomized default Sentinel rule weights so 2x threshold bursts can reach >= 75.

-- Deduplicate any hypothetical active duplicates before creating unique partial index
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY target_type, target_id, action_type, rule_key
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM sentinel_containments
  WHERE state = 'active'
)
UPDATE sentinel_containments sc
SET state = 'expired',
    expires_at = LEAST(sc.expires_at, NOW()),
    updated_at = NOW()
FROM ranked r
WHERE sc.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sentinel_containments_active_unique
  ON sentinel_containments(target_type, target_id, action_type, rule_key)
  WHERE state = 'active';

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_created
  ON sentinel_containments(created_at DESC);

ALTER TABLE sentinel_telemetry_buckets
  DROP CONSTRAINT IF EXISTS sentinel_telemetry_buckets_scope_type_check;

ALTER TABLE sentinel_telemetry_buckets
  ADD CONSTRAINT sentinel_telemetry_buckets_scope_type_check
  CHECK (scope_type IN ('user', 'org', 'ip_hash', 'resource', 'global'));

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_window_lookup
  ON sentinel_telemetry_buckets(scope_type, scope_key, signal_type, window_minutes, bucket_start DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_user_60m
  ON sentinel_telemetry_buckets(bucket_start DESC)
  WHERE scope_type = 'user' AND window_minutes = 60;

CREATE INDEX IF NOT EXISTS idx_background_jobs_dead_letter_created
  ON background_jobs(created_at ASC)
  WHERE status = 'dead_letter';

CREATE INDEX IF NOT EXISTS idx_background_jobs_email_24h
  ON background_jobs(job_type, status, created_at DESC)
  WHERE job_type = 'email.send';

CREATE INDEX IF NOT EXISTS idx_webhooks_active_org
  ON webhooks(organization_id)
  WHERE active = TRUE AND organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status_created
  ON webhook_deliveries(status, created_at DESC)
  WHERE status IN ('pending', 'failed', 'dead_letter');

CREATE INDEX IF NOT EXISTS idx_transfers_active_size
  ON transfers(status) INCLUDE (total_size_bytes)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_transfers_server_key_share_present
  ON transfers(status, expires_at)
  WHERE server_key_share IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_reminder_email_present
  ON transfers(status, expires_at)
  WHERE reminder_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dropboxes_reminder_email_present
  ON dropboxes(status, expires_at)
  WHERE reminder_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_consumed
  ON password_reset_tokens(consumed_at)
  WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_email_change_tokens_consumed
  ON email_change_tokens(consumed_at)
  WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_signup_email_otps_consumed
  ON signup_email_otps(consumed_at)
  WHERE consumed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mfa_login_challenges_consumed
  ON mfa_login_challenges(consumed_at)
  WHERE consumed_at IS NOT NULL;

UPDATE sentinel_rule_configs
SET weight = 40,
    updated_at = NOW()
WHERE rule_key IN (
  'auth.credential_stuffing',
  'transfer.velocity_spike',
  'network.pow_bypass_burst',
  'quota.storage_burst'
)
  AND updated_by_user_id IS NULL
  AND weight < 40;
