-- Widen org_policies.max_ttl_seconds and request_templates.default_ttl_seconds
-- CHECK constraints from 7 days (604800s) to 30 days (2592000s) for Pro/Team tiers.

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'org_policies'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%max_ttl_seconds%'
  LOOP
    EXECUTE format('ALTER TABLE org_policies DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  ALTER TABLE org_policies
    ADD CONSTRAINT org_policies_max_ttl_seconds_check
    CHECK (
      max_ttl_seconds IS NULL OR (max_ttl_seconds >= 300 AND max_ttl_seconds <= 2592000)
    );

  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'request_templates'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%default_ttl_seconds%'
  LOOP
    EXECUTE format('ALTER TABLE request_templates DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  ALTER TABLE request_templates
    ADD CONSTRAINT request_templates_default_ttl_seconds_check
    CHECK (
      default_ttl_seconds >= 3600 AND default_ttl_seconds <= 2592000
    );
END $$;
