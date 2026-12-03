-- Gateward Security Hardening Fix Pass 1 (H-1..H-7, M-1..M-9, L-5..L-7)
-- Idempotent migration adding explicit organization_id scoping to transfers so
-- org-scoped API keys and revoked-member checks never fall back to permissive NULL scopes.

ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_transfers_organization
  ON transfers(organization_id)
  WHERE organization_id IS NOT NULL;

UPDATE transfers AS t
SET organization_id = COALESCE(
  t.storage_org_id,
  (SELECT d.organization_id FROM dropboxes d WHERE d.id = t.dropbox_id LIMIT 1),
  (SELECT m.organization_id FROM matters m WHERE m.id = t.matter_id LIMIT 1),
  (SELECT b.organization_id FROM dispatch_batches b WHERE b.id = t.batch_id LIMIT 1)
)
WHERE t.organization_id IS NULL
  AND (
    t.storage_org_id IS NOT NULL
    OR t.dropbox_id IS NOT NULL
    OR t.matter_id IS NOT NULL
    OR t.batch_id IS NOT NULL
  )
  AND COALESCE(
    t.storage_org_id,
    (SELECT d.organization_id FROM dropboxes d WHERE d.id = t.dropbox_id LIMIT 1),
    (SELECT m.organization_id FROM matters m WHERE m.id = t.matter_id LIMIT 1),
    (SELECT b.organization_id FROM dispatch_batches b WHERE b.id = t.batch_id LIMIT 1)
  ) IS NOT NULL;
