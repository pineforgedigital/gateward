-- Pass 2 Audit Batch 4 (M-1): Index Hygiene
-- Drop redundant/duplicate indexes and add missing hot-path indexes for dropbox owner listing and quorum ceremony reaping.

DROP INDEX IF EXISTS idx_sessions_user;
DROP INDEX IF EXISTS idx_operator_sandbox_expires;

CREATE INDEX IF NOT EXISTS idx_dropboxes_owner_created
  ON dropboxes(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quorum_ceremonies_expires
  ON quorum_ceremonies(expires_at);
