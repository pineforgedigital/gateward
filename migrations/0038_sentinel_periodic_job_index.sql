-- 0038_sentinel_periodic_job_index.sql
-- Extends idx_background_jobs_periodic_unique to include 'sentinel.sweep'
-- alongside 'reaper.sweep' and 'webhooks.dispatch' for singleton worker scheduling.

WITH ranked_periodic AS (
  SELECT
    id,
    ROW_NUMBER() OVER (PARTITION BY job_type ORDER BY created_at DESC, id DESC) AS rn
  FROM background_jobs
  WHERE status IN ('pending', 'running', 'failed')
    AND job_type IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep')
)
UPDATE background_jobs bj
SET status = 'completed',
    completed_at = NOW(),
    locked_at = NULL,
    locked_by = NULL,
    last_error = COALESCE(bj.last_error, 'Deduplicated duplicate periodic job on migration 0038.')
FROM ranked_periodic rp
WHERE bj.id = rp.id
  AND rp.rn > 1;

DROP INDEX IF EXISTS idx_background_jobs_periodic_unique;

CREATE UNIQUE INDEX idx_background_jobs_periodic_unique
  ON background_jobs(job_type)
  WHERE status IN ('pending', 'running', 'failed')
    AND job_type IN ('reaper.sweep', 'webhooks.dispatch', 'sentinel.sweep');
