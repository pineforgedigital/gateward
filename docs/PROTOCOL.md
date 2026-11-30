# Gateward Wire Protocol & Cryptographic Specification (v1 / v2)

Status: **Frozen Wire Specification**
Scope: Browser web application (`gateward.dev`), official Node.js CLI (`gateward`), offline `/verify` inspector, and signed webhook consumers.

---

## 1. Primitive & Encoding Rules

- **Symmetric Authenticated Encryption:** `AES-256-GCM` with a fresh random `12`-byte (`96`-bit) IV per encryption operation and `128`-bit (`16`-byte) authentication tag.
- **Wire Ciphertext Packing:** All AES-256-GCM blobs in Gateward use the canonical concatenation:
  `[12-byte IV || ciphertext || 16-byte GCM tag]` (`28` bytes total overhead).
- **Binary Encoding:** Standard unpadded RFC 4648 §5 **Base64URL** (`[A-Za-z0-9-_]`, no `=`).
- **Character Encoding:** Strict UTF-8 (`TextEncoder` / fatal `TextDecoder`).
- **Key Exchange:** `X25519` (RFC 7748), `32`-byte raw public keys, PKCS#8 DER private keys client-side.
- **Key Derivation:** `HKDF-SHA-256` and `PBKDF2-HMAC-SHA-256` (`600,000` iterations).
- **Recovery Key Human Encoding:** `256`-bit (`32`-byte) key encoded as canonical unpadded RFC 4648 Base32 (`ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`, `52` characters), prefixed and hyphen-grouped in 4-char blocks: `GW-XXXX-XXXX-...`.

---

## 2. Transfer Key Schedule & Encryption (v1 & v2)

A transfer is identified by a canonical UUIDv4 string `transferUuid`.

### 2.1 Master Material (`IKM`)
- Base key: `MTK` (`32` random bytes; carried solely in URL `#<MTK>` or wrapped asymmetrically).
- Optional Split-Key Email Share: `KeyB` (`32` random bytes stored transiently on the server as `server_key_share`).
- Optional 2FA PIN Share: `pinKey` (`32` bytes derived from the recipient's PIN).

The HKDF input keying material (`IKM`) is constructed in fixed positional order:
```
IKM = MTK (32B) [|| KeyB (32B)] [|| pinKey (32B)]
```
*(In Split-Key Email delivery, the URL `#fragment` carries `KeyA` in the `MTK` slot while the server holds `KeyB`.)*

### 2.2 Subkey Derivation
Using `HKDF-SHA-256`:
- `salt = UTF8(transferUuid)`
- `metadataKey = HKDF-SHA-256(IKM, salt, info = "gateward-v1-metadata", length = 256 bits)`
- `payloadKey  = HKDF-SHA-256(IKM, salt, info = "gateward-v1-payload",  length = 256 bits)`

### 2.3 Metadata Payloads (`encrypted_metadata`)
Encrypted with `AES-256-GCM(key = metadataKey, aad = UTF8(transferUuid))`:

- **v1 (`kind: "secret" | "file"`):**
  ```json
  {
    "version": 1,
    "kind": "secret" | "file",
    "filename": "optional-sanitized-name",
    "mimeType": "text/plain; charset=utf-8",
    "originalSizeBytes": 1234,
    "chunkCount": 1,
    "chunkSizeBytes": 5242880
  }
  ```
- **v2 (`kind: "bundle"`, 1–50 files):**
  ```json
  {
    "version": 2,
    "kind": "bundle",
    "files": [
      {
        "name": "sanitized-basename.ext",
        "mimeType": "application/octet-stream",
        "size": 1024,
        "byteOffset": 0,
        "byteLength": 1024
      }
    ],
    "originalSizeBytes": 1024,
    "chunkCount": 1,
    "chunkSizeBytes": 5242880
  }
  ```
  Validation invariants: filenames must be basename-only (`1..255` chars, no `/`, `\`, `.`, `..`, or ASCII control bytes); file ranges must be strictly contiguous starting at `0` with `sum(byteLength) === originalSizeBytes`.
  Optional zero-knowledge structured intake answers (`intakeResponses?: Array<{ key: string, label: string, value: string }>`, max `10` entries, `key` matching `/^[a-z0-9_]{1,40}$/`, `label` `1..100` chars, `value` `<= 1000` chars) may be included inside `v1` or `v2` metadata and are strictly omitted when absent so legacy ciphertexts remain byte-compatible.

### 2.4 Chunk Framing (`transfers/<transferUuid>/chunk-<chunkIndex>`)
- Default chunk size: `CHUNK_SIZE_BYTES = 5,242,880` bytes (`5 MiB`).
- Chunk count: `totalSizeBytes === 0 ? 1 : ceil(totalSizeBytes / chunkSizeBytes)`. A `0`-byte payload emits 1 authenticated empty chunk (`28` wire bytes).
- For each `chunkIndex` in `0 .. chunkCount - 1`:
  - `isLastChunk = (chunkIndex === chunkCount - 1) ? 1 : 0`
  - `chunkAAD = UTF8(transferUuid) || uint32_be(chunkIndex) || uint8(isLastChunk)`
  - `wireChunk = AES-256-GCM(key = payloadKey, iv = 12B random, plaintext = chunkSlice, aad = chunkAAD)`

---

## 3. 2FA PIN & Account Split-Key Derivation

### 3.1 2FA Transfer PIN (`PBKDF2-HMAC-SHA-256`)
- Parameters: `iterations = 600,000`, `salt = 16` random bytes (`pin_salt`), output = `512` bits (`64` bytes).
- Split:
  - `bytes[0..31]`: `pinAuthVerifier` (`32` bytes, Base64URL-sent to server, hashed with Argon2id as `pin_verifier_hash`).
  - `bytes[32..63]`: `pinKey` (`32` bytes, stays strictly client-side and mixes into `IKM`).

### 3.2 Account Password Split Keys & Vault Keypair
- Parameters: `iterations = 600,000`, `salt = 16` random bytes (`kdf_salt`), output = `512` bits (`64` bytes).
- Split:
  - `bytes[0..31]`: `authVerifier` (sent to server for Argon2id verification).
  - `bytes[32..63]`: `rawKek` (imported locally as `AES-256-GCM` key `kek`).
- Account X25519 private key wrapping:
  - Primary vault blob (`encrypted_private_key`): `AES-256-GCM(key = kek, plaintext = privateKeyPkcs8, aad = UTF8("gateward-v1-account-privkey-kek"))`.
  - Recovery vault blob (`recovery_encrypted_private_key`): `AES-256-GCM(key = recoveryKey (32B), plaintext = privateKeyPkcs8, aad = UTF8("gateward-v1-account-privkey-recovery"))`.
  - Recovery possession proof: `HMAC-SHA-256(key = X25519(userPrivateKey, serverEphemeralPublicKey), data = UTF8(challengeId))`.

---

## 4. Asymmetric X25519 Wrapping (Inbound Dropboxes, Contacts & Team Envelopes)

1. Sender generates ephemeral `X25519` keypair `(ephPub, ephPriv)`.
2. `sharedSecret = X25519(ephPriv, recipientPublicKey)` (`32` bytes).
3. Derive `256`-bit `wrapKey` via `HKDF-SHA-256`:
   - `salt = UTF8(transferUuid)`
   - **Personal Dropbox / Direct Contact Drop:**
     - `info = UTF8("gateward-v1-mtk-wrap")`
     - `aad  = UTF8(transferUuid)`
   - **Team Org Dropbox Per-Member Envelope (`transfer_key_envelopes`):**
     - `info = UTF8("gateward-v1-mtk-wrap-member")`
     - `aad  = UTF8("${transferUuid}:${recipientUserId}")`
4. `wrapped_mtk = AES-256-GCM(key = wrapKey, plaintext = MTK (32B), aad = aad)` (`60` bytes wire length).

---

## 5. Private Transfer Labels (`encrypted_sender_label`)

- Plaintext JSON: `{ "version": 1, "label": "...", "note"?: "...", "tags"?: ["..."] }` (`label` 1–120 chars, `note` <= 500 chars, <= 5 tags of <= 32 chars).
- Encryption: `AES-256-GCM(key = userKek, plaintext = UTF8(json), aad = UTF8("gateward-v1-transfer-label|${transferUuid}|${ownerUserId}"))`.

---

## 6. Passkey PRF Biometric Vault Unlock (`prf_wrapped_vault_key`)

- Per-credential `prf_salt`: `32` random bytes.
- Wrapping key: `HKDF-SHA-256(IKM = prfOutput (>= 32B), salt = prf_salt, info = UTF8("gateward-v1-passkey-prf-vault"), length = 256 bits)`.
- Plaintext bundle: `0x01 (1B version) || rawKek (32B) || privateKeyPkcs8`.
- AAD: `UTF8("gateward-v1-prf-vault:${userId}:${credentialId}")`.
- Ciphertext: `AES-256-GCM(key = prfWrapKey, plaintext = bundle, aad = aad)`.

---

## 7. Tamper-Evident Audit Hash Chain (`gateward-audit-v1`)

- Genesis hash (`seq` first event in a `chain_user_id` chain): `"0".repeat(64)`.
- Canonical pipe-delimited string (`UTF-8`):
  ```
  gateward-audit-v1|<seq>|<id>|<transferId ?? "">|<actorUserId ?? "">|<eventType>|<ipHashPrefix.slice(0,12)>|<ISO-8601-UTC-MS>|<prevEventHash>
  ```
  where timestamp format is `YYYY-MM-DDTHH:mm:ss.sssZ`.
- Event digest: lowercase 64-char hex `SHA-256(UTF8(canonicalString))`.

---

## 8. API Keys & Signed Webhooks

- **API Key Token Format:** `gw_live_<32-byte-base64url>` (`51` chars). Server stores only `key_prefix` (first `16` chars) and lowercase hex `SHA-256(UTF8(token))`.
- **Webhook Secret At-Rest Encryption:** `AES-256-GCM` under `HKDF-SHA-256(IKM = WEBHOOK_SECRET_ENCRYPTION_KEY, info = "gateward-v1-webhook-secret-kek")` with `aad = UTF8("gateward-v1-webhook-secret:${webhookId}")`.
- **Webhook Request Headers:**
  - `X-Gateward-Event`: event type string (e.g. `transfer.created`)
  - `X-Gateward-Delivery`: delivery UUID
  - `X-Gateward-Timestamp`: Unix epoch seconds (`t`)
  - `X-Gateward-Signature`: `t=<unix_sec>,v1=<lowercase_hex_hmac_sha256>` where HMAC key is `UTF8(signingSecret)` and signed message is `UTF8("${t}.${rawJsonBody}")`. Default consumer replay tolerance: `300` seconds.

---

## 9. Tamper-Evident Governance Audit Hash Chain (`gateward-gov-audit-v1`)

- Scope tuple: `(scope_type, scope_id)` where `scope_type ∈ { "user", "org" }` and `scope_id` is the user UUID or organization UUID.
- Genesis hash for each `(scope_type, scope_id)` chain: `"0".repeat(64)`.
- Recursive sorted-key canonical JSON (`canonicalJsonStringify`) sorts object keys lexicographically at every depth so PostgreSQL `JSONB` storage preserves byte-identical canonical representations.
- Canonical pipe-delimited string (`UTF-8`):
  ```
  gateward-gov-audit-v1|<seq>|<id>|<scopeType>|<scopeId>|<actorUserId ?? "">|<eventType>|<targetId ?? "">|<canonicalJsonStringify(metadata)>|<ipHashPrefix.slice(0,12)>|<ISO-8601-UTC-MS>|<prevEventHash>
  ```
- Event digest: lowercase 64-char hex `SHA-256(UTF8(canonicalString))`.

---

## 10. Ed25519 Signed Delivery & Shredding Receipts (`gateward-receipt-v1`)

- Key algorithm: `Ed25519` (`32`-byte raw public key published at `GET /api/well-known/receipt-keys`).
- Key identifier: `key_id = "gw-ed25519-" + lowercase_hex(SHA-256(rawPublicKey32B)).slice(0, 16)`.
- Signed message (`UTF-8`):
  ```
  gateward-receipt-v1\n<canonicalJsonStringify(receipt)>
  ```
  where `receipt` includes `version: "gateward-receipt-v1"`, `transfer_id`, `direction`, `status`, `created_at`, `revealed_at`, `burned_at`, `storage_purged_at`, `chunk_count`, `envelopes_purged`, `audit_event_hashes`, `issued_at`, and `key_id`.
- Envelope fields: `{ receipt, algorithm: "Ed25519", key_id, public_key, signature }` with `public_key` (`32B`) and `signature` (`64B`) encoded as unpadded Base64URL.
- **Recipient Attestation Certificates (`gateward-attestation-v1`):**
  - Signed over `"gateward-attestation-v1\n" + canonicalJsonStringify(receipt)` with `version: "gateward-attestation-v1"`, `transfer_id`, `payload_sha256_hex`, `statement_text`, `signer_label`, `attested_at`, `issued_at`, `key_id`, plus optional sequential chain fields (`attestation_step`, `required_attestation_count`, `previous_attestation_hash`).
  - Optional visual signature stamp commitment fields (`signature_sha256_hex`: 64-char lowercase hex SHA-256 of the flattened PNG stamp; `signature_mode`: `"drawn" | "typed"`) are included **only** when the recipient attaches a visual stamp and omitted otherwise so legacy receipts remain byte-compatible.

---

## 10a. Encrypted Visual Attestation Signature Stamps (`gateward-v1-attestation-sig`)

- Optional flattened Canvas 2D PNG signature/initials stamp (`8..65,536` bytes) encrypted client-side by the recipient to the sender's `X25519` public key (`sender_public_key`) before `POST /api/transfers/[id]/attest` (gracefully falling back to hash-only commitment `signature_sha256_hex` + `signature_mode` if `sender_public_key` is unavailable).
- **Key derivation:**
  1. Recipient generates fresh ephemeral `X25519` keypair `(ephPub, ephPriv)`.
  2. `sharedSecret = X25519(ephPriv, senderPublicKey)` (`32` bytes).
  3. `sigKey = HKDF-SHA-256(IKM = sharedSecret, salt = UTF8(transferUuid), info = UTF8("gateward-v1-attestation-sig"), length = 256 bits)`.
- **Encryption:**
  - `aad = UTF8("gateward-v1-attestation-sig:" + transferUuid + ":" + signatureSha256Hex)`
  - `encrypted_signature = AES-256-GCM(key = sigKey, iv = 12B random, plaintext = pngBytes, aad = aad)` (`36..65,564` wire bytes).
- **Sender Inspection:** `GET /api/transfers/[id]/attestation` returns `signature_envelopes` only to the authenticated transfer sender (omitted from `?download=1` public JSON receipts); the sender decrypts in RAM and verifies `SHA-256(decryptedPng) === receipt.signature_sha256_hex`.

---

## 11. Accountless Encrypted Recipient Acknowledgements (`gateward-v1-recipient-ack`)

- Optional one-shot confirmation note encrypted strictly in browser RAM by an accountless recipient to the authenticated sender's `X25519` public key.
- Plaintext constraint: UTF-8 string, trimmed `1..500` characters (`<= 2,000` UTF-8 bytes).
- Key derivation:
  1. Recipient generates fresh ephemeral `X25519` keypair `(ephPub, ephPriv)`.
  2. `sharedSecret = X25519(ephPriv, senderPublicKey)` (`32` bytes).
  3. `ackKey = HKDF-SHA-256(IKM = sharedSecret, salt = UTF8(transferUuid), info = UTF8("gateward-v1-recipient-ack"), length = 256 bits)`.
- Encryption:
  - `aad = UTF8("gateward-v1-recipient-ack:" + transferUuid)`
  - `encrypted_ack = AES-256-GCM(key = ackKey, iv = 12B random, plaintext = UTF8(message), aad = aad)` (`[12B IV || ciphertext || 16B GCM tag]`, `29..2,028` bytes).
- Authorization & lifecycle:
  - Successful `POST /api/transfers/[id]/reveal` returns opaque `sender_public_key` and a stateless 15-minute `ack_token` (`v1.<expUnixSec>.<HMAC-SHA-256>`).
  - `POST /api/transfers/[id]/ack` allows a single submission (`UNIQUE(transfer_id)`) while `status IN ('active', 'burned')`, `expires_at > NOW()`, and not manually burned.
  - Preserved until `expires_at` so senders can inspect notes after Burn-After-View; shredded on manual burn or reaper expiry cleanup.

---

## 12. Download Budgets (`max_downloads`) & Embargoed Release (`available_at`)

- **Exact Download Budgets:** Optional integer `max_downloads ∈ [1, 25]` (`null` = unlimited until `expires_at`; `1` aligns identically with `burn_after_view = true`). Atomically decremented via `SELECT ... FOR UPDATE OF t`; transitioning `status = 'burned'`, setting `burn_grace_until`, and triggering S3 purge via `/confirm-burn` strictly on the final allowed download (`is_final_download = true`). Organization `force_burn_after_view = true` rejects `max_downloads > 1` or `null`.
- **Embargoed / Scheduled Release:** Optional ISO-8601 `available_at` strictly in the future and `< expires_at` (bounded by plan and org TTL ceiling). While `NOW() < available_at`, `POST /reveal` and `POST /otp/request` return HTTP `425 Too Early` (`code: "TRANSFER_NOT_YET_AVAILABLE"`) without decrementing counters, minting OTPs, or exposing ciphertext; `status !== 'active'` or `expires_at <= NOW()` takes precedence and returns uniform HTTP `410`.

---

## 13. M-of-N Shamir Quorum Dropboxes (`GF(256)` Polynomial `0x11b`)

- **Finite Field Arithmetic:** Pure TypeScript table-free arithmetic over `GF(2^8)` defined by the AES irreducible polynomial $x^8 + x^4 + x^3 + x + 1$ (`0x11b`).
  - Addition: bitwise XOR (`a ^ b`).
  - Multiplication: constant-8-iteration Russian peasant algorithm (`gf256Mul`).
  - Inversion: Fermat's Little Theorem exponentiation `a^(-1) = a^254` (`gf256Inv`).
- **Secret Splitting (`splitSecret`) & Reconstruction (`combineShares`):**
  - Bounds: `2 <= M <= N <= 10`; evaluation points `x = 1, 2, ..., N`.
  - Independently splits each of the `32` bytes of `MTK` using a random degree-`(M-1)` polynomial with constant term $a_0 = \text{MTK}[i]$; coefficients are zeroed immediately after evaluation.
  - Lagrange interpolation at `x = 0` reconstructs `MTK` from any `M` distinct valid shares.
- **Packed Quorum Share Format (`33` bytes):** `1B share_index || 32B y_bytes` (`QUORUM_SHARE_PAYLOAD_BYTES = 33`).
- **Member Share Wrapping (`61` bytes):**
  - `HKDF-SHA-256` info: `"gateward-v1-quorum-share-wrap"`
  - `aad = UTF8("${transferUuid}:${recipientUserId}:${shareIndex}")`
  - `wrapped_mtk = AES-256-GCM(iv = 12B, plaintext = packedShare33B, aad)` -> `12 + 33 + 16 = 61` bytes.
- **Ceremony Peer Re-Wrapping (`61` bytes):**
  - Initiator creates an ephemeral X25519 keypair in RAM (`ceremonyPublicKey` registered via `POST /api/transfers/[id]/quorum/ceremonies`).
  - Peer active org member holding a share unwraps locally, then re-wraps to `ceremonyPublicKey`:
    - `HKDF-SHA-256` info: `"gateward-v1-quorum-ceremony-rewrap"`
    - `aad = UTF8("${transferUuid}:${ceremonyId}:${approverUserId}")`
  - On `POST .../finalize`, the server filters approvals strictly against currently `status = 'active'` organization members holding valid `transfer_key_envelopes` rows, logs `quorum.approved` on approval, and returns initiator + peer re-wrapped shares for client-side Lagrange reconstruction.

---

## 14. Versioned X25519 Identity Keys (`user_keys`)

- Each account maintains monotonically increasing key versions (`version >= 1`) in `user_keys` with status ∈ `{'active', 'decrypt_only', 'retired'}` and partial unique index guaranteeing at most one `'active'` key per user.
- `POST /api/auth/keys/rotate` atomically demotes the prior `'active'` key to `'decrypt_only'`, inserts `version + 1` as `'active'`, updates `users.public_key` / `users.encrypted_private_key` to point to the newest key, and records `identity_key.rotated` in user governance audit history.
- Inbound dropboxes and contact drops persist `recipient_key_version` on `transfers` (personal/contact) or `transfer_key_envelopes` (team), enabling clients to unwrap historical submissions using historical `decrypt_only` private keys even after rotation or Passkey PRF unlock.
- Password rotation (`POST /api/auth/password/change`) locks all `active` and `decrypt_only` rows in `user_keys` with `FOR UPDATE` and requires atomic `rewrapped_user_keys` covering every decryptable version (`409 KEY_SYNC_CONFLICT` on mismatch).

---

## 15. Envelope-Encrypted BYOS S3/R2 Storage (`gateward-v1-byos`)

- Organization admins can configure BYOS S3-compatible or Cloudflare R2 object storage in `org_storage_configs`.
- **Credential Envelope Encryption:**
  - `KEK = HKDF-SHA-256(IKM = UTF8(BYOS_CREDENTIAL_ENCRYPTION_KEY), salt = empty, info = "gateward-v1-byos-cred-kek", length = 256 bits)`
  - `aad = UTF8("gateward-v1-byos:${organizationId}:${fieldName}")` where `fieldName ∈ { "access_key_id", "secret_access_key" }`.
  - Encrypted fields stored as `[12B random IV || ciphertext || 16B AES-GCM tag]`.
- **SSRF & Lifecycle Guards:**
  - Storage endpoints enforce `https:` (HTTP allowed strictly for loopback when `ALLOW_DEV_LOOPBACK_STORAGE="true"` and `NODE_ENV !== "production"`), block RFC1918/CGNAT/link-local/metadata/IPv4-mapped IPv6 targets, and validate resolved DNS records before `HeadBucket`/`ListObjectsV2` probing.
  - Transfers initialized while BYOS is active stamp `transfers.storage_org_id = orgId` so resume, verification, reveal, and purge operations always hit the exact originating backend; `DELETE /api/orgs/[id]/storage` rejects with `409 BYOS_ACTIVE_TRANSFERS_EXIST` while unpurged BYOS transfers remain.

---

## 16. Production Stripe Billing Webhook Verification

- `POST /api/billing/webhooks/stripe` verifies the `Stripe-Signature` header (`t=<unixSeconds>,v1=<hexHmac>,...`) exclusively via native Web Crypto HMAC-SHA-256 over the exact raw request body string `"${t}.${rawBody}"`.
- Fails closed with HTTP `503` if `STRIPE_WEBHOOK_SECRET` is unset.
- Rejects timestamps outside a strict ±5 minute (`300s`) replay window and performs constant-time signature comparison across all `v1` entries.
- Runs `INSERT INTO billing_webhook_events ... ON CONFLICT (event_id) DO NOTHING`, `users` tier/subscription state updates, and `billing.plan_changed` governance audit insertion inside a single PostgreSQL transaction so duplicate deliveries are idempotent and transient DB failures still retry cleanly.

---

## 17. Multi-Tenant Custom Domains & Tenant Isolation

- Organization owners/admins register bare RFC hostnames (`org_custom_domains`, max `10` per org; rejects IPs, `localhost`, reserved internal TLDs, wildcards, ports, paths, and primary app hosts).
- DNS ownership requires a matching `TXT` record at `_gateward-verify.<hostname>` equal to the generated `gw-verify-<hex>` token (a dev override `ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE=true` is gated strictly to `localhost`/`127.0.0.1` `NEXT_PUBLIC_APP_URL`).
- `src/proxy.ts` strips any client-supplied `x-gateward-custom-org-id` / `x-gateward-custom-hostname` headers on every request, short-circuits on primary app hosts before touching PostgreSQL, and resolves verified tenant hosts via a bounded 30-second / 500-entry LRU cache in `src/lib/orgs/domains.ts` (never caching `null` on transient DB errors; immediately evicted on domain verify or delete).
- Public dropbox pages and endpoints (`/u/[id]`, `GET /api/dropboxes/[id]/public`, `POST /api/dropboxes/[id]/init`, `POST /api/dropboxes/[id]/complete`) enforce `dropbox.organization_id === x-gateward-custom-org-id` when served on a custom domain, returning uniform HTTP `410` on mismatch.

---

## 18. Zero-CAPTCHA Web Crypto SHA-256 Proof-of-Work (`pow_consumed_nonces`)

- To prevent automated abuse of public unauthenticated endpoints (`POST /api/dropboxes/[id]/init`, `POST /api/transfers/[id]/otp/request`, `POST /api/auth/signup`) without third-party CAPTCHA scripts, clients request a challenge from `GET /api/security/pow-challenge?purpose=<dropbox_init|otp_request|auth_signup>`.
- **Challenge Format:** `<base64url(payloadJson)>.<base64url(HMAC-SHA-256)>` signed with `POW_HMAC_SECRET` (or domain-separated `IP_HASH_PEPPER`), encoding `{ v: 1, purpose, difficulty_bits, nonce, issued_at, expires_at }` (5-minute TTL, `difficulty_bits` from `POW_DIFFICULTY_BITS`, default `16` in prod, `0` disables).
- **Client & CLI Work:** Dedicated Web Worker (`pow-solver.worker.ts`) or Node CLI finds a hex `nonce` where `SHA-256(UTF8("${challenge}:${nonce}"))` has at least `difficulty_bits` leading zero bits, submitted via `X-Gateward-PoW-Challenge` and `X-Gateward-PoW-Nonce`.
- **Single-Use Replay Guard:** Verified challenges atomically insert `(nonce, expires_at)` into `pow_consumed_nonces` (`ON CONFLICT DO NOTHING`), rejecting replays with HTTP `403` (`POW_REPLAYED`); expired nonces are purged by `runReaperSweep()`.

---

## 19. Ephemeral Bi-Directional Client Exchange Rooms (`gateward-v1-room-*`)

- **Room Root Key (`roomKey`) & Optional 2FA PIN Mixing:**
  - Host generates client-side UUIDv4 `roomId` and 256-bit `roomKey` (32 bytes, placed strictly in `#<roomKey>` for accountless external guests; never transmitted to any server).
  - Effective IKM is `roomKey` (32 bytes) when unprotected, or `roomKey || pinKey` (64 bytes, where `pinKey` + `pinAuthVerifier` come from 600,000 PBKDF2-SHA-256 over `pin_salt`) when PIN-protected.
- **Knowledge-of-Key Gate (`access_verifier`):**
  - `access_verifier = HKDF-SHA-256(IKM, salt = UTF8(roomId), info = "gateward-v1-room-auth", length = 256 bits)`.
  - Server stores only Argon2id hashes (`access_verifier_hash`, `pin_verifier_hash`), enforcing PoW (`room_access`) and row-locked 5-strike auto-burn (`burnAndPurgeRoom`) on guest PIN failures.
  - Successful guest verification mints a 30-minute stateless HMAC-SHA-256 session token (`X-Gateward-Room-Token`, domain `"gateward-room-session-v1"`) bound to `roomId`.
- **Host/Team X25519 Vault Envelopes (`room_key_envelopes`):**
  - X25519 ECDH -> `HKDF-SHA-256(sharedSecret, salt = UTF8(roomId), info = "gateward-v1-room-key-wrap", length = 256 bits)` -> `AES-256-GCM(aad = UTF8("${roomId}:${recipientUserId}"))` wrapping `roomKey` (`60` bytes) or `roomKey || pinKey` (`92` bytes).
- **Room Metadata & Per-Item Subkeys:**
  - `roomMetaKey = HKDF-SHA-256(IKM, salt = UTF8(roomId), info = "gateward-v1-room-meta", length = 256 bits)`, `aad = UTF8("gateward-v1-room-meta:${roomId}")`.
  - Per-item salt `UTF8("${roomId}:${itemId}")` (client-generated UUIDv4 `itemId`) derives `itemMetaKey` (`info = "gateward-v1-room-item-meta"`, `aad = UTF8("gateward-v1-room-item-meta:${roomId}:${itemId}")`) and `itemPayloadKey` (`info = "gateward-v1-room-item-payload"`).
  - Encrypted notes use `AES-256-GCM(itemPayloadKey, aad = UTF8("gateward-v1-room-note:${roomId}:${itemId}"))`; chunked files reuse 5 MiB `AES-256-GCM` framing under `itemPayloadKey` + `transferUuid = itemId` stored under `rooms/${roomId}/items/${itemId}/chunk-${i}`.
- **Burn, Purge & Ed25519 Room Shredding Receipt (`gateward-room-receipt-v1`):**
  - `burnAndPurgeRoom()` and `runReaperSweep()` delete all S3/BYOS `rooms/${roomId}/` objects, delete `room_key_envelopes` and `room_item_chunks`, and overwrite `exchange_rooms.encrypted_room_meta` (`\x`) and `room_items` (`status = 'purged'`, `encrypted_metadata = \x`, `encrypted_note = NULL`).
  - `GET /api/rooms/[id]/receipt` returns an Ed25519 signature over `"gateward-room-receipt-v1\n${canonicalJson(receipt)}"` verifiable strictly offline in `/verify` and `gateward receipt verify`.

