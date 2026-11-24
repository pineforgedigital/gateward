-- Gateward Migration 0005: Passkey WebAuthn PRF Biometric Vault Unlock
-- Stores per-credential 32-byte PRF salts and client-side AES-256-GCM wrapped vault key bundles.

ALTER TABLE passkeys
  ADD COLUMN IF NOT EXISTS prf_salt BYTEA,
  ADD COLUMN IF NOT EXISTS prf_wrapped_vault_key BYTEA,
  ADD COLUMN IF NOT EXISTS prf_enrolled_at TIMESTAMPTZ;
