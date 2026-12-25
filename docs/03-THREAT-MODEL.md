# Gateward — Security & Threat Model

- **Document:** `03-THREAT-MODEL.md`
- **Version:** 2.0
- **Scope:** Trust boundaries, adversary profiles, attack vectors across all v1.x surfaces, HTTP security headers, and explicit out-of-scope threats.
- **Cryptographic Wire Spec:** [`docs/PROTOCOL.md`](PROTOCOL.md)

---

## 1. Core Assets & Trust Boundaries

### Protected Assets
1. **Plaintext Payloads & Metadata:** Secrets, files, original filenames, MIME types, intake responses, matter titles, room notes, and private sender labels.
2. **Cryptographic Keys:** Master Transfer Keys (`MTK`), Split-Key shares (`KeyA` / `KeyB`), Exchange Room keys (`roomKey`), user X25519 identity keypairs (`user_keys`), Vault KEKs, and Recovery Keys.
3. **Server-Held Wrapping & Signing Secrets:** `RECEIPT_SIGNING_PRIVATE_KEY` (Ed25519), `BYOS_CREDENTIAL_ENCRYPTION_KEY`, `WEBHOOK_SECRET_ENCRYPTION_KEY`, `TOTP_SECRET_ENCRYPTION_KEY`, `POW_HMAC_SECRET`, `IP_HASH_PEPPER`, and scoped `gw_live_` API keys.
4. **Platform Integrity & Multi-Tenant Isolation:** Browser JavaScript served from `gateward.dev` and tenant isolation across verified custom domains.
5. **Storage & Compute Quotas:** Object storage capacity (R2/MinIO/BYOS), PostgreSQL rate-limit/PoW tables, and SMTP/webhook dispatch capacity.

### Trust Boundaries
- **Trusted Zone (Client Browser / CLI):** Plaintext data, unencrypted filenames, and raw symmetric/asymmetric decryption keys exist *only* in client RAM (and temporary OPFS Web Worker files wiped on download close/unmount).
- **Untrusted / Blind Zone (Gateward App, Worker, PostgreSQL, R2/MinIO/BYOS):** Treated as honest-but-curious or potentially compromised for payload confidentiality. Never receives plaintext payloads, filenames, or `#fragment` keys.
- **Explicit Exception — Split-Key Email Delivery (`KeyA`):** When a sender selects Split-Key Email delivery without a 2FA PIN, the email share (`KeyA`) passes transiently through server memory solely to dispatch the handoff email before being discarded. It is never written to PostgreSQL, `background_jobs`, or logs (enforced by `src/lib/email/delivery.ts`). For cryptographic isolation even from an actively compromised server process, senders should add a 2FA PIN or share the magic link out-of-band.

---

## 2. Core Attack Vectors & Technical Defenses

| Threat / Attack Vector | Impact | Primary Technical Defense |
| :--- | :--- | :--- |
| **Database or Storage Dump** | Attacker steals Postgres rows and R2/MinIO/BYOS objects. | All payloads, filenames, matter titles, room notes, and labels are client-side `AES-256-GCM` encrypted. `#fragment` keys never reach the server; user private keys are client-side wrapped. |
| **XSS / Malicious JS Injection** | **Critical.** Attacker steals plaintext or `#fragment` keys in browser RAM. | Per-request cryptographic nonce CSP (`'strict-dynamic'`), `object-src 'none'`, `base-uri 'none'`, static tests enforcing zero `dangerouslySetInnerHTML`, zero inline `style={{}}`, zero `console.*`, and zero external `<img>` origins. |
| **Link-Preview Bots (Slack, iMessage, Scanners)** | Automated `GET` crawlers burn a single-view transfer before the recipient opens it. | `GET /d/[id]` renders only a neutral landing screen. Ciphertext fetch and burn-counter updates happen solely on explicit user-triggered `POST /reveal`. |
| **PIN / Passphrase Brute Force** | Attacker guesses a 2FA PIN on `/d/[id]` or `/r/[id]`. | Client-side PBKDF2-HMAC-SHA-256 (600,000 iterations) split-key derivation + server Argon2id verification + sliding-window rate limits + **row-locked 5-strike auto-burn**. |
| **Chunk Reordering or Truncation** | Compromised storage/server swaps or truncates 5 MiB chunks. | Every chunk binds `AES-256-GCM` AAD `UTF8(transferUuid) || uint32_be(chunkIndex) || uint8(isLastChunk)`. Missing, reordered, or truncated chunks fail GCM tag verification (`OperationError`). |
| **Storage Exhaustion & Orphaned Chunks** | Abusive uploads or closed tabs leave orphaned ciphertext blobs. | Short-lived presigned `PUT` URLs, plan size/count quotas, PoW on public init endpoints, background reaper (`reaper.sweep`) purging `pending` transfers >4h and expired/burned blobs, plus a **32-day R2 Object Lifecycle backstop**. |
| **URL `#fragment` Leakage & Strict Mode Scrub Loss** | Key leaks via Referer/history, or React Strict Mode double-mount drops scrubbed keys. | `Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Referrer-Policy: no-referrer` globally; `/d/[id]`, `/reset-password`, and `/verify-email` scrub via `src/lib/security/fragment-key-cache.ts` (see §3.1). |
| **Clickjacking / UI Redressing** | Attacker embeds `/d/[id]` or `/u/[id]` in an `<iframe>`. | `frame-ancestors 'none'` in CSP and `X-Frame-Options: DENY`. |
| **MITM Key Substitution (Contacts & Teams)** | Compromised server swaps an X25519 public key. | Human-readable SHA-256 **Key Fingerprints** for out-of-band verification plus monotonic `user_keys` versioning (`recipient_key_version`). |
| **Audit Log Tampering & IP Privacy Leaks** | Operator/attacker alters history or extracts visitor IPs. | Separate SHA-256 hash chains for transfers (`audit_events`) and governance (`governance_audit_events`), Ed25519 signed receipts verified offline at `/verify`, and HMAC-salted IP hashes only (`IP_HASH_PEPPER`). |

---

## 3. Newer Surface Threat Analysis & Compensating Controls

### 3.1 React Strict Mode & `fragment-key-cache.ts` RAM Handling
- **Threat:** Scrubbing `window.location.hash` (or `?token=`) via raw `history.replaceState` during `useEffect` mount breaks React Strict Mode double-mounts in `next dev` (mount #1 scrubs the URL so mount #2 sees an empty hash and shows *"Incomplete link"*), while naive persistent caching would leave sensitive keys in memory after navigation.
- **Defense:** All URL secret/token scrubbing is centralized in `src/lib/security/fragment-key-cache.ts` (`consumeFragmentKey` on `/d/[id]`, `consumeUrlToken` on `/reset-password` and `/verify-email`). It parks the extracted token in a module-level `Map` before calling `history.replaceState(history.state, "", cleanPath)`, deletes it synchronously on `pagehide`, and cancels a deferred eviction timer only if a Strict Mode remount immediately reclaims the scope.
- **Guardrail:** `src/lib/security/__tests__/security-audit.test.ts` statically fails the build if raw `history.replaceState(` appears anywhere else in non-test `src/`.

### 3.2 Exchange Rooms (`/r/[id]#<roomKey>`) & Locked Fragment Policy (`P1-10`)
- **Locked Policy Decision (`P1-10`):** Unlike single-use `/d/[id]` transfers, `/r/[id]` intentionally **keeps `#<roomKey>` in the browser address bar** so accountless external guests can refresh tabs and bookmark multi-day exchange rooms without losing room access.
- **Accepted Trade-Off:** Because `#<roomKey>` stays in the URL bar, it remains visible to local browser history, shoulder-surfing, screenshots, or privileged browser extensions on the guest's device. `#<roomKey>` is **never** sent in HTTP requests, `Referer` headers (`Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Referrer-Policy: no-referrer`), or server logs.
- **Compensating Controls:**
  1. **Optional 2FA PIN Mixing:** When PIN protection is enabled, `roomKey || pinKey` forms the HKDF IKM—possessing `#<roomKey>` alone cannot decrypt room metadata/items or compute `access_verifier`.
  2. **Knowledge-of-Key Gate & 5-Strike Burn:** `POST /api/rooms/[id]/access` enforces PoW (`room_access`), rate limiting (`20 / 5 min`), Argon2id `access_verifier` + `pin_verifier` checks, and row-locked auto-burn (`burnAndPurgeRoom`) after 5 failed PIN attempts.
  3. **Short-Lived Session Token:** Successful unlock returns a 30-minute stateless HMAC-SHA-256 `X-Gateward-Room-Token` bound to `roomId`.
  4. **Hard Ephemerality & Burn:** Rooms auto-expire at or before 7 days (Free) or 30 days (Pro & Team), support instant host burn (`burnAndPurgeRoom`), and issue Ed25519 room shredding receipts (`gateward-room-receipt-v1`).

### 3.3 BYOS S3/R2 Storage
- **Threats:** Credential theft from DB compromise, SSRF via malicious S3 endpoint URLs pointing at cloud metadata (`169.254.169.254`) or internal networks, and orphaned unpurged objects when an org deletes its BYOS config.
- **Defenses:**
  - `access_key_id` and `secret_access_key` in `org_storage_configs` are envelope-encrypted with `AES-256-GCM` under HKDF-derived `BYOS_CREDENTIAL_ENCRYPTION_KEY` bound to `aad = "gateward-v1-byos:${organizationId}:${fieldName}"`.
  - Endpoints enforce `https:` (loopback HTTP allowed only when `ALLOW_DEV_LOOPBACK_STORAGE=true` and `NODE_ENV !== "production"`), validate DNS resolution and reject private/RFC1918/CGNAT/link-local/metadata/IPv4-mapped IPv6 addresses before `HeadBucket`/`ListObjectsV2`.
  - Transfers and rooms created under BYOS pin `storage_org_id = orgId` so resume, reveal, and reaper purge always target the originating bucket; `DELETE /api/orgs/[id]/storage` rejects with `409 BYOS_ACTIVE_TRANSFERS_EXIST` while unpurged BYOS transfers or rooms remain.

### 3.4 Multi-Tenant Custom Domains & Tenant Isolation
- **Threats:** Host-header / custom-header spoofing (`x-gateward-custom-org-id`), cross-tenant dropbox enumeration on a firm's custom domain, and stale DNS/cache mapping after domain removal.
- **Defenses:**
  - `src/proxy.ts` unconditionally strips client-supplied `x-gateward-custom-org-id` and `x-gateward-custom-hostname` on every incoming request before resolving verified hosts.
  - Domain ownership requires a matching DNS TXT record at `_gateward-verify.<hostname>` (`gw-verify-<hex>`). Wildcards, IPs, `localhost`, ports, paths, and primary app hosts are rejected (`ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE=true` is restricted to `localhost`/`127.0.0.1` `NEXT_PUBLIC_APP_URL`).
  - Host lookups use a bounded 30-second / 500-entry LRU cache that never caches `null` on transient DB errors and evicts immediately on verification or deletion.
  - Public dropbox endpoints (`/u/[id]`, `/public`, `/init`, `/complete`) enforce `dropbox.organization_id === x-gateward-custom-org-id` on custom domains, returning a uniform `410` on mismatch.

### 3.5 API Keys & Signed Webhooks (SSRF Guard)
- **Threats:** Bearer token DB leaks, forged webhook deliveries, replay attacks, and SSRF against internal VPC/metadata endpoints via webhook callback URLs.
- **Defenses:**
  - `gw_live_<32B base64url>` API keys are stored only as `SHA-256` hashes with explicit scope enforcement and `120 req/min` rate limits.
  - Webhook signing secrets are `AES-256-GCM` encrypted at rest (`WEBHOOK_SECRET_ENCRYPTION_KEY`); outbound deliveries sign `"${timestamp}.${rawJsonBody}"` with HMAC-SHA-256 (`X-Gateward-Signature`, 300s replay window).
  - `assertSafeWebhookTarget()` validates HTTPS (loopback allowed only with `ALLOW_DEV_LOOPBACK_WEBHOOKS=true` in non-production) and blocks private/loopback/metadata IPs on resolved DNS records prior to every `fetch` (10s timeout, 4 KiB bounded error body read, exponential backoff + dead-lettering).

### 3.6 Zero-CAPTCHA Proof-of-Work Anti-Abuse (`pow_consumed_nonces`)
- **Threat:** Automated spam/flooding against unauthenticated public endpoints (`dropbox_init`, `otp_request`, `auth_signup`, `room_access`, `abuse_report`, `auth_recovery`) without introducing third-party CAPTCHA scripts that violate strict CSP.
- **Defense:** Clients solve a signed SHA-256 leading-zero-bits challenge (`POW_DIFFICULTY_BITS`, default `16` in prod) inside a dedicated `worker-src 'self'` Web Worker (`pow-solver.worker.ts`). Verified challenges atomically insert the nonce into `pow_consumed_nonces` (`ON CONFLICT DO NOTHING`) to block replays (`403 POW_REPLAYED`), and expired nonces are swept by the reaper.

### 3.7 Bulk Dispatch Abuse
- **Threat:** Abusive mass email/link generation or cross-recipient key reuse in `dispatch_batches`.
- **Defense:** Plan-tiered recipient caps (`5` Free / `25` Pro / `50` Team), dedicated sliding-window rate limits (`batch_create` 10/hr; `batch_tx_init`, `batch_send_email`, `batch_box_invite` 150/hr), fresh independent client-side keys per recipient row, and one-click batch revocation (`POST /api/batches/[id]/revoke`).

### 3.8 Local Image Redaction & PII Scanner Limits
- **Scope & Limits (Explicit):**
  - Both tools execute **100% locally inside the browser** with zero server transmission or third-party dependencies.
  - **Image Redaction (`src/lib/privacy/redact-image.ts`):** Uses Canvas 2D and `toBlob()` flattening to permanently destroy underlying redacted pixel regions and strip EXIF/GPS metadata. Supports **PNG, JPEG, and WebP** images only—it does **not** redact PDFs, Office documents, or vector files.
  - **PII Preflight Scanner (`src/lib/privacy/pii-scanner.ts`):** Best-effort heuristic scanner detecting PEM private keys, common API token prefixes, SSNs, Luhn-valid payment cards, and ABA routing numbers. Bounded to `MAX_PII_SCAN_BYTES = 262,144` (`256 KiB`) per text/file for linear $O(n)$ browser safety; intended as an advisory pre-flight guardrail, **never** a DLP or regulatory compliance guarantee.

### 3.9 Auditor Compliance Pack Exports
- **Threat:** Unauthorized export or accidental plaintext/PII leakage in compliance bundles.
- **Defense:** `GET /api/audit/compliance-pack` enforces session auth, org RBAC (`owner`/`admin` for org scope), plan entitlement (`auditExport`), and rate limiting (`10 / 5 min`). Exports include only transfer/governance metadata, SHA-256 hash chains, Ed25519 receipts/attestations, and `governance_audit_events` (`compliance.pack_exported`)—zero plaintext payloads, keys, or raw IPs—and verify offline at `/verify`.

### 3.10 Zero-Knowledge Public Abuse Reporting & Metadata-Only Operator Takedowns
- **Threats:**
  1. **Existence Oracle via Abuse Endpoint:** An attacker probes `POST /api/abuse/report` with arbitrary UUIDs to enumerate whether a transfer, dropbox, or room exists or is active.
  2. **Accidental `#fragment` Key Leakage in Reports:** A reporter pastes a full link (`https://gateward.dev/d/<id>#<key>`) into the free-text reason field, exposing decryption key material to Postgres and operators.
  3. **Operator Privilege Escalation or Plaintext Exposure:** Unauthorized accounts discover `/operator` or `/api/operator/*`, an API key (`gw_live_*`) or unverified email gains operator elevation, or operators view user data/ciphertexts.
- **Defenses:**
  1. **Strict Zero-Oracle Reporting:** `abuse_reports.target_id` has **no** foreign key constraint. `POST /api/abuse/report` enforces IP rate limiting (`5 / hr`) and Web Crypto PoW (`abuse_report`), never queries `transfers`/`dropboxes`/`exchange_rooms`, and uniformly returns `202 Accepted` for any valid UUID + category.
  2. **Client & Server `#fragment` Redaction:** `stripFragmentKeysFromText()` strips control characters, replaces any `#...` fragment attached to pasted URLs with `#[fragment-redacted]`, and redacts standalone `#[A-Za-z0-9_-]{16,}` tokens both in `ReportAbuseModal.tsx` and server-side in Zod validation before database persistence.
  3. **Operator Elevation, Sentinel & Non-Discoverability:** Operator access is disabled by default unless `OPERATOR_EMAILS` is explicitly configured. `requireOperatorApiSession()` rejects any `Authorization` header (`gw_live_*` API keys), requires an active interactive `gw_session` cookie, requires `email_verified_at IS NOT NULL`, and matches `OPERATOR_EMAILS` — returning uniform `404` on `/api/operator/*` and `notFound()` on `/operator` otherwise. Operator Sentinel controls live under `/operator` and require a 30-minute operator unlock plus 10-minute step-up re-authentication for destructive/enforcement actions.
  4. **Metadata-Only Operator Takedowns & Audit Chain:** Operators see only UUIDs, lifecycle states, chunk/byte counts, salted IP hash prefixes, and sanitized report categories/reasons—never ciphertexts, filenames, titles, `reminder_email`, or user emails. Emergency burns immediately revoke access, purge S3/BYOS objects and Postgres envelopes/keys/schedules, close linked open reports, and append `operator.report_triaged` / `operator.resource_takedown` to the SHA-256 `governance_audit_events` hash chain.

---

## 4. Required HTTP Security Headers (`src/lib/security/csp.ts` & `src/proxy.ts`)

Every dynamic response enforces per-request nonced headers via `src/proxy.ts`:

```text
Content-Security-Policy:
  default-src 'none';
  script-src 'nonce-{RANDOM_NONCE}' 'strict-dynamic';
  style-src 'self' 'nonce-{RANDOM_NONCE}';
  img-src 'self' blob: data:;
  font-src 'self';
  connect-src 'self' <S3_PUBLIC_ENDPOINT> [<BYOS_ALLOWED_STORAGE_ORIGINS>] https:;
  frame-src blob:;
  worker-src 'self';
  object-src 'none';
  frame-ancestors 'none';
  base-uri 'none';
  form-action 'self';
  upgrade-insecure-requests;

Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Referrer-Policy: no-referrer
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Permissions-Policy: camera=(), microphone=(), geolocation=()
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
```

*(Notes: In `next dev`, CSP includes `'unsafe-eval'`, `'unsafe-inline'` styles, and local HMR WebSockets. In non-production loopback test environments where `ALLOW_DEV_LOOPBACK_STORAGE=true`, `upgrade-insecure-requests` and `HSTS` are omitted so `next start` can upload directly to local HTTP MinIO.)*

---

## 5. Explicit Out-of-Scope Threats

Gateward's zero-knowledge architecture cannot defend against:
1. **Compromised Client Endpoint:** Keyloggers, malware, or malicious browser extensions running on the sender's or recipient's device.
2. **Compromised Server JS Supply Chain (Pre-Reproducible Builds):** A malicious party controlling `gateward.dev` hosting could serve modified client JS unless verifiable/reproducible bundle hashes are adopted (`P3-5`).
3. **Post-Decryption Recipient Exfiltration:** A legitimate recipient taking a photo, screen recording, or copying decrypted text/files.
4. **HIPAA / PHI Regulatory Workloads:** Explicitly prohibited by product scope and Terms of Service.
