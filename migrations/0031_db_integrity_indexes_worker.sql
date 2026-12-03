-- Section 0 DB Integrity, Indexing, Pruning & Worker Concurrency (H-8, H-9, M-10, M-11)

-- 1. Preserve immutable actor_user_id UUIDs on user deletion so org SHA-256 governance
-- audit chains never break via ON DELETE SET NULL (H-8).
DO $$
DECLARE
  fk_name TEXT;
BEGIN
  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att
      ON att.attrelid = con.conrelid
     AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'governance_audit_events'::regclass
      AND con.contype = 'f'
      AND att.attname = 'actor_user_id'
  LOOP
    EXECUTE format(
      'ALTER TABLE governance_audit_events DROP CONSTRAINT IF EXISTS %I',
      fk_name
    );
  END LOOP;
END $$;

-- 2. Deduplicate any concurrent pending/running periodic jobs before enforcing partial uniqueness (M-11).
WITH ranked_periodic AS (
  SELECT
    id,
    ROW_NUMBER() OVER (PARTITION BY job_type ORDER BY created_at DESC, id DESC) AS rn
  FROM background_jobs
  WHERE status IN ('pending', 'running')
    AND job_type IN ('reaper.sweep', 'webhooks.dispatch')
)
UPDATE background_jobs bj
SET status = 'completed',
    completed_at = NOW(),
    locked_at = NULL,
    locked_by = NULL,
    last_error = COALESCE(bj.last_error, 'Deduplicated duplicate periodic job on migration 0031.')
FROM ranked_periodic rp
WHERE bj.id = rp.id
  AND rp.rn > 1;

-- 3. Missing operational, pruning & worker queue indexes (H-9, M-10, M-11).
CREATE INDEX IF NOT EXISTS idx_users_created_at_desc
  ON users(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dropboxes_created_at_desc
  ON dropboxes(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transfers_dropbox
  ON transfers(dropbox_id)
  WHERE dropbox_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_created_at_desc
  ON transfers(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_exchange_rooms_created_at_desc
  ON exchange_rooms(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sessions_user_expires
  ON sessions(user_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_recovery_challenges_expires
  ON recovery_challenges(expires_at);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_prune
  ON webhook_deliveries(created_at ASC)
  WHERE status IN ('delivered', 'dead_letter');

CREATE INDEX IF NOT EXISTS idx_governance_audit_event_type_seq
  ON governance_audit_events(event_type, seq DESC);

CREATE INDEX IF NOT EXISTS idx_background_jobs_pending
  ON background_jobs(run_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE UNIQUE INDEX IF NOT EXISTS idx_background_jobs_periodic_unique
  ON background_jobs(job_type)
  WHERE status IN ('pending', 'running')
    AND job_type IN ('reaper.sweep', 'webhooks.dispatch');

CREATE INDEX IF NOT EXISTS idx_background_jobs_completed_prune
  ON background_jobs(completed_at ASC)
  WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_processed
  ON billing_webhook_events(processed_at ASC);

CREATE INDEX IF NOT EXISTS idx_operator_sandbox_expires
  ON operator_sandbox_sessions(expires_at ASC);
