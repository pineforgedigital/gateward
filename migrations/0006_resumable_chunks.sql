-- Gateward Migration 0006: Resumable Chunk Manifest & Burn Lease Hardening

CREATE TABLE IF NOT EXISTS transfer_chunks (
  transfer_id UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL CHECK (chunk_index >= 0),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  etag TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (transfer_id, chunk_index)
);

ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS burn_grace_until TIMESTAMPTZ;
