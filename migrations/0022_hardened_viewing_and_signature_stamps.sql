-- M23: Hardened Viewing (Fence View) & Visual Signature Stamps on Delivery Attestations

-- 1. Optional Fence View focus-curtain preview enforcement on outbound transfers
ALTER TABLE transfers
  ADD COLUMN IF NOT EXISTS require_fence_view BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Optional visual signature stamp commitment + sender-encrypted PNG envelope on attestations
ALTER TABLE transfer_attestations
  ADD COLUMN IF NOT EXISTS signature_sha256_hex CHAR(64),
  ADD COLUMN IF NOT EXISTS signature_mode TEXT,
  ADD COLUMN IF NOT EXISTS signature_ephemeral_public_key BYTEA,
  ADD COLUMN IF NOT EXISTS encrypted_signature BYTEA;

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'transfer_attestations'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%signature_mode%'
  LOOP
    EXECUTE format('ALTER TABLE transfer_attestations DROP CONSTRAINT %I', constraint_name);
  END LOOP;

  ALTER TABLE transfer_attestations
    ADD CONSTRAINT transfer_attestations_signature_mode_check
    CHECK (signature_mode IS NULL OR signature_mode IN ('drawn', 'typed'));
END $$;
