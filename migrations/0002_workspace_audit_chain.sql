-- Gateward Migration v0002: Zero-Knowledge Sender Labels & Hash-Chained Audit Trail
-- Ensures PostgreSQL backfill hashes match src/lib/audit/chain.ts byte-for-byte.

-- 1. Optional KEK-encrypted private label/note/tags for sender dashboard & search
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS encrypted_sender_label BYTEA;

-- 2. Cryptographic sequence + per-user hash chain on audit_events
ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS seq BIGSERIAL;

ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS chain_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS prev_event_hash TEXT;

ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS event_hash TEXT;

-- Normalize existing timestamps to UTC millisecond precision before hashing
UPDATE audit_events
SET created_at = date_trunc('milliseconds', created_at)
WHERE event_hash IS NULL;

-- Populate linear chain owner per transfer (COALESCE(sender_id, recipient_id))
UPDATE audit_events ae
SET chain_user_id = COALESCE(t.sender_id, t.recipient_id)
FROM transfers t
WHERE ae.transfer_id = t.id
  AND ae.chain_user_id IS NULL
  AND ae.event_hash IS NULL;

-- Assign seq on unhashed rows in strict chronological order so seq ASC matches created_at ASC
WITH base AS (
  SELECT COALESCE(MAX(seq), 0) AS max_hashed_seq
  FROM audit_events
  WHERE event_hash IS NOT NULL
),
ranked AS (
  SELECT
    id,
    (SELECT max_hashed_seq FROM base)
      + ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS new_seq
  FROM audit_events
  WHERE event_hash IS NULL
)
UPDATE audit_events ae
SET seq = r.new_seq
FROM ranked r
WHERE ae.id = r.id;

SELECT setval(
  pg_get_serial_sequence('audit_events', 'seq'),
  GREATEST(COALESCE((SELECT MAX(seq) FROM audit_events), 1), 1),
  EXISTS(SELECT 1 FROM audit_events)
);

-- Deterministic backfill matching buildAuditCanonicalString() + SHA-256 hex digest
DO $$
DECLARE
  r RECORD;
  v_last_user UUID;
  v_has_group BOOLEAN := FALSE;
  v_prev_hash TEXT;
  v_ts_iso TEXT;
  v_canonical TEXT;
  v_hash TEXT;
BEGIN
  FOR r IN
    SELECT id, seq, chain_user_id, transfer_id, actor_user_id, event_type, ip_hash, created_at
    FROM audit_events
    WHERE event_hash IS NULL
    ORDER BY chain_user_id NULLS FIRST, seq ASC
  LOOP
    IF (NOT v_has_group) OR (r.chain_user_id IS DISTINCT FROM v_last_user) THEN
      v_has_group := TRUE;
      v_last_user := r.chain_user_id;

      IF r.chain_user_id IS NULL THEN
        SELECT event_hash INTO v_prev_hash
        FROM audit_events
        WHERE chain_user_id IS NULL
          AND event_hash IS NOT NULL
        ORDER BY seq DESC
        LIMIT 1;
      ELSE
        SELECT event_hash INTO v_prev_hash
        FROM audit_events
        WHERE chain_user_id = r.chain_user_id
          AND event_hash IS NOT NULL
        ORDER BY seq DESC
        LIMIT 1;
      END IF;

      IF v_prev_hash IS NULL THEN
        v_prev_hash := repeat('0', 64);
      END IF;
    END IF;

    v_ts_iso := to_char(
      date_trunc('milliseconds', r.created_at) AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
    );

    v_canonical := concat_ws(
      '|',
      'gateward-audit-v1',
      r.seq::text,
      r.id::text,
      COALESCE(r.transfer_id::text, ''),
      COALESCE(r.actor_user_id::text, ''),
      r.event_type,
      LEFT(COALESCE(r.ip_hash, ''), 12),
      v_ts_iso,
      v_prev_hash
    );

    v_hash := encode(sha256(convert_to(v_canonical, 'UTF8')), 'hex');

    UPDATE audit_events
    SET prev_event_hash = v_prev_hash,
        event_hash = v_hash
    WHERE id = r.id;

    v_prev_hash := v_hash;
  END LOOP;
END
$$;

ALTER TABLE audit_events
  ALTER COLUMN seq SET NOT NULL;
ALTER TABLE audit_events
  ALTER COLUMN prev_event_hash SET NOT NULL;
ALTER TABLE audit_events
  ALTER COLUMN event_hash SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_chain_user_seq
  ON audit_events(chain_user_id, seq ASC);
