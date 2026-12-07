-- Migration 0042: Sentinel Persistent Triage Status & False-Positive Suppression Window
-- 1. Persist operator triage decisions ('unreviewed', 'confirmed', 'false_positive') on sentinel_containments.
-- 2. Record suppress_until so false-positive lifts suppress immediate re-triggering during the active window.

ALTER TABLE sentinel_containments
  ADD COLUMN IF NOT EXISTS triage_status TEXT NOT NULL DEFAULT 'unreviewed';

ALTER TABLE sentinel_containments
  ADD COLUMN IF NOT EXISTS triaged_at TIMESTAMPTZ;

ALTER TABLE sentinel_containments
  ADD COLUMN IF NOT EXISTS triaged_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE sentinel_containments
  ADD COLUMN IF NOT EXISTS triage_note TEXT;

ALTER TABLE sentinel_containments
  ADD COLUMN IF NOT EXISTS suppress_until TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE sentinel_containments DROP CONSTRAINT IF EXISTS sentinel_containments_triage_status_check;
  ALTER TABLE sentinel_containments
    ADD CONSTRAINT sentinel_containments_triage_status_check
    CHECK (triage_status IN ('unreviewed', 'confirmed', 'false_positive'));
END
$$;

CREATE INDEX IF NOT EXISTS idx_sentinel_containments_fp_suppression
  ON sentinel_containments(target_type, target_id, rule_key, suppress_until DESC)
  WHERE triage_status = 'false_positive' AND suppress_until IS NOT NULL;
