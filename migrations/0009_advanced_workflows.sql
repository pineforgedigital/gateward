-- M9: Advanced Ephemeral Transfer Workflows
-- 1. Enforce max_downloads 1..25 ceiling & add embargoed release timestamp (available_at)
-- 2. Structured zero-knowledge dropbox intake prompts (intake_schema_json)
-- 3. Accountless encrypted recipient acknowledgements (transfer_acknowledgements)

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'transfers_max_downloads_check'
  ) THEN
    ALTER TABLE transfers
      ADD CONSTRAINT transfers_max_downloads_check
      CHECK (max_downloads IS NULL OR (max_downloads >= 1 AND max_downloads <= 25));
  END IF;
END $$;

ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS available_at TIMESTAMPTZ;

ALTER TABLE dropboxes
  ADD COLUMN IF NOT EXISTS intake_schema_json JSONB;

CREATE TABLE IF NOT EXISTS transfer_acknowledgements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL UNIQUE REFERENCES transfers(id) ON DELETE CASCADE,
  ephemeral_public_key BYTEA NOT NULL,
  encrypted_ack BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
