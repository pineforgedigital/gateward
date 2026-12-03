-- Pass 2 Batch 1 (C1-H1): Preserve immutable actor_user_id and transfer_id UUID snapshots
-- in audit_events so user or transfer deletion never breaks SHA-256 transfer audit chains
-- or exported Compliance Packs via ON DELETE SET NULL.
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
    WHERE con.conrelid = 'audit_events'::regclass
      AND con.contype = 'f'
      AND att.attname IN ('actor_user_id', 'transfer_id')
  LOOP
    EXECUTE format(
      'ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS %I',
      fk_name
    );
  END LOOP;
END $$;
