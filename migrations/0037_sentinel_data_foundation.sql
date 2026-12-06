-- 0037_sentinel_data_foundation.sql
-- Gateward Sentinel Data Foundation: metadata-only boundary telemetry,
-- aligned rollup buckets, cohort/account baselines, time-boxed reversible
-- containments, tunable rule weights/modes (shadow by default), and
-- cooldown-deduplicated alert outbox.

CREATE TABLE IF NOT EXISTS sentinel_rule_configs (
  rule_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  domain TEXT NOT NULL CHECK (domain IN ('auth', 'transfer', 'abuse', 'quota', 'network')),
  mode TEXT NOT NULL DEFAULT 'shadow' CHECK (mode IN ('off', 'shadow', 'enforce')),
  weight INTEGER NOT NULL DEFAULT 10 CHECK (weight >= 0 AND weight <= 1000),
  window_minutes SMALLINT NOT NULL DEFAULT 60 CHECK (window_minutes IN (5, 15, 30, 60, 1440)),
  threshold_count INTEGER NOT NULL DEFAULT 10 CHECK (threshold_count >= 1),
  containment_action TEXT NOT NULL CHECK (
    containment_action IN (
      'pow_step_up',
      'rate_limit_tighten',
      'upload_cooldown',
      'link_creation_pause',
      'guest_access_throttle'
    )
  ),
  containment_ttl_minutes INTEGER NOT NULL DEFAULT 30 CHECK (
    containment_ttl_minutes >= 5 AND containment_ttl_minutes <= 1440
  ),
  cooldown_minutes INTEGER NOT NULL DEFAULT 60 CHECK (
    cooldown_minutes >= 1 AND cooldown_minutes <= 1440
  ),
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO sentinel_rule_configs (
  rule_key,
  display_name,
  description,
  domain,
  mode,
  weight,
  window_minutes,
  threshold_count,
  containment_action,
  containment_ttl_minutes,
  cooldown_minutes
)
VALUES
  (
    'auth.credential_stuffing',
    'Credential stuffing burst',
    'Elevated failed sign-in attempts across accounts or IP hashes within a short window.',
    'auth',
    'shadow',
    35,
    15,
    12,
    'pow_step_up',
    30,
    60
  ),
  (
    'auth.mfa_bruteforce',
    'MFA verification brute-force',
    'Repeated invalid TOTP or recovery verification attempts against an account or IP hash.',
    'auth',
    'shadow',
    45,
    15,
    8,
    'rate_limit_tighten',
    30,
    60
  ),
  (
    'transfer.velocity_spike',
    'Transfer creation velocity spike',
    'Unusually rapid link creation volume relative to the account or cohort baseline.',
    'transfer',
    'shadow',
    30,
    60,
    40,
    'link_creation_pause',
    30,
    120
  ),
  (
    'transfer.pin_otp_probe',
    'Recipient PIN or OTP probing',
    'Repeated failed recipient unlock code or PIN verification probes on public delivery links.',
    'transfer',
    'shadow',
    40,
    15,
    15,
    'guest_access_throttle',
    30,
    60
  ),
  (
    'abuse.report_cluster',
    'Abuse report clustering',
    'Multiple independent metadata-only safety reports targeting related resources or senders.',
    'abuse',
    'shadow',
    50,
    60,
    5,
    'upload_cooldown',
    60,
    180
  ),
  (
    'network.pow_bypass_burst',
    'Proof-of-Work challenge failure burst',
    'Repeated missing, expired, or invalid Proof-of-Work headers on public endpoints.',
    'network',
    'shadow',
    35,
    15,
    10,
    'rate_limit_tighten',
    30,
    60
  ),
  (
    'quota.storage_burst',
    'Storage reservation burst',
    'Repeated quota boundary hits or oversized multipart upload reservation spikes.',
    'quota',
    'shadow',
    25,
    60,
    20,
    'upload_cooldown',
    30,
    120
  )
ON CONFLICT (rule_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS sentinel_telemetry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (
    severity IN ('info', 'low', 'medium', 'high', 'critical')
  ),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  ip_hash TEXT,
  route_key TEXT NOT NULL,
  status_code SMALLINT,
  weight_points INTEGER NOT NULL DEFAULT 0 CHECK (weight_points >= 0),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_created
  ON sentinel_telemetry_events(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_signal_created
  ON sentinel_telemetry_events(signal_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_actor_created
  ON sentinel_telemetry_events(actor_user_id, created_at DESC)
  WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_events_ip_created
  ON sentinel_telemetry_events(ip_hash, created_at DESC)
  WHERE ip_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS sentinel_telemetry_buckets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_start TIMESTAMPTZ NOT NULL,
  window_minutes SMALLINT NOT NULL CHECK (window_minutes IN (5, 15, 30, 60, 1440)),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'org', 'ip_hash', 'global')),
  scope_key TEXT NOT NULL,
  signal_type TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  total_bytes BIGINT NOT NULL DEFAULT 0 CHECK (total_bytes >= 0),
  risk_points INTEGER NOT NULL DEFAULT 0 CHECK (risk_points >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bucket_start, window_minutes, scope_type, scope_key, signal_type)
);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_lookup
  ON sentinel_telemetry_buckets(scope_type, scope_key, signal_type, bucket_start DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_telemetry_buckets_prune
  ON sentinel_telemetry_buckets(bucket_start);

CREATE TABLE IF NOT EXISTS sentinel_baselines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('cohort', 'user', 'org')),
  scope_key TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  window_minutes SMALLINT NOT NULL CHECK (window_minutes IN (5, 15, 30, 60, 1440)),
  plan_tier TEXT CHECK (plan_tier IS NULL OR plan_tier IN ('free', 'pro', 'team')),
  maturity_band TEXT CHECK (
    maturity_band IS NULL OR maturity_band IN ('new', 'warming', 'established')
  ),
  sample_count INTEGER NOT NULL DEFAULT 0 CHECK (sample_count >= 0),
  mean_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (mean_value >= 0),
  stddev_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (stddev_value >= 0),
  p95_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (p95_value >= 0),
  p99_value DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (p99_value >= 0),
  last_computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (scope_type, scope_key, metric_key, window_minutes)
);

CREATE INDEX IF NOT EXISTS idx_sentinel_baselines_scope_metric
  ON sentinel_baselines(scope_type, metric_key, window_minutes);

CREATE INDEX IF NOT EXISTS idx_sentinel_baselines_computed
  ON sentinel_baselines(last_computed_at);

CREATE TABLE IF NOT EXISTS sentinel_containments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'org', 'ip_hash', 'resource')),
  target_id TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (
    action_type IN (
      'pow_step_up',
      'rate_limit_tighten',
      'upload_cooldown',
      'link_creation_pause',
      'guest_access_throttle'
    )
  ),
  rule_key TEXT NOT NULL REFERENCES sentinel_rule_configs(rule_key) ON UPDATE CASCADE,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'expired', 'lifted')),
  risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score >= 0),
  reason_code TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  lifted_at TIMESTAMPTZ,
  lifted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  lift_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > starts_at AND expires_at <= starts_at + INTERVAL '24 hours'),
  CHECK ((state = 'lifted') = (lifted_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_active_target
  ON sentinel_containments(target_type, target_id, action_type)
  WHERE state = 'active';

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_active_expires
  ON sentinel_containments(expires_at)
  WHERE state = 'active';

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_rule_created
  ON sentinel_containments(rule_key, created_at DESC);

CREATE TABLE IF NOT EXISTS sentinel_alert_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'webhook', 'console')),
  severity TEXT NOT NULL CHECK (
    severity IN ('info', 'low', 'medium', 'high', 'critical')
  ),
  rule_key TEXT REFERENCES sentinel_rule_configs(rule_key) ON UPDATE CASCADE ON DELETE SET NULL,
  containment_id UUID REFERENCES sentinel_containments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'sent', 'suppressed', 'failed')
  ),
  cooldown_until TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sentinel_alert_outbox_pending
  ON sentinel_alert_outbox(next_attempt_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_sentinel_alert_outbox_dedupe_cooldown
  ON sentinel_alert_outbox(dedupe_key, cooldown_until DESC);

CREATE INDEX IF NOT EXISTS idx_sentinel_alert_outbox_created
  ON sentinel_alert_outbox(created_at DESC);
