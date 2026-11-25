-- M11.5: Single-Use Web Crypto Proof-of-Work Anti-Abuse Nonces
CREATE TABLE IF NOT EXISTS pow_consumed_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pow_consumed_nonces_expires
  ON pow_consumed_nonces (expires_at);
