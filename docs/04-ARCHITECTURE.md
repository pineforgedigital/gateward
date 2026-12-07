# Gateward — System Architecture & Data Flow

- **Document:** `04-ARCHITECTURE.md`
- **Version:** 2.0
- **Wire Protocol Source of Truth:** [`docs/PROTOCOL.md`](PROTOCOL.md)
- **Scope:** Infrastructure topology, standalone web + worker containers, core data flows (Transfers, Dropboxes, Exchange Rooms, BYOS), PostgreSQL `SKIP LOCKED` job worker, deletion guarantees, and repository layout.

---

## 1. High-Level Topology (Local Dev vs. Production)

Gateward is built for local-to-production parity without proprietary SaaS runtime dependencies. Production targets Docker standalone containers (`next build` standalone web server + `scripts/worker.mjs` background daemon) deployed on Railway or Fly.io alongside managed PostgreSQL 18, Cloudflare R2, and Resend/Postmark SMTP.

| Layer | Local Development (Docker) | Production (`gateward.dev`) | Purpose |
| :--- | :--- | :--- | :--- |
| **Web & API** | Next.js 16 (`npm run dev` / `start`) | Docker standalone container (Railway / Fly.io) | App Router UI, auth, presigned URL generation, metadata, audit & receipt APIs |
| **Background Worker** | `npm run worker` (`scripts/worker.mjs`) | Dedicated worker container (`scripts/worker.mjs`) | `SKIP LOCKED` queue consumer: reaper sweeps, webhook dispatch, email & reminder delivery |
| **Database** | PostgreSQL 18 (Docker, `:5432`) | Managed PostgreSQL 18 (7-day metadata-only backups) | Accounts, wrapped keys, transfer/dropbox/room metadata, hash-chained audits, jobs, rate limits |
| **Object Storage** | MinIO (Docker, `:9000`) | Cloudflare R2 (versioning & backups disabled) + Org BYOS S3/R2 | Stores opaque `AES-256-GCM` 5 MiB ciphertext chunks |
| **Transactional Email** | Mailpit (Docker SMTP `:1025` / UI `:8025`) | Resend / Postmark SMTP (`src/lib/email/mailer.ts`) | Split-key links, OTP codes, password reset, email verification, expiry reminders |
| **DNS & Edge** | `localhost:3000` | Cloudflare DNS + TLS (plus org custom domains via `src/proxy.ts`) | TLS termination, SPF/DKIM/DMARC, verified custom domain routing |

### Critical Storage & CORS Rules
- Presigned URLs target the S3 API endpoint directly (`S3_PUBLIC_ENDPOINT`, e.g., `https://<account_id>.r2.cloudflarestorage.com` in R2 or `http://localhost:9000` in MinIO).
- Buckets are strictly private (no public read access) with CORS permitting `PUT` and `GET` from `NEXT_PUBLIC_APP_URL` (and verified org custom domains).
- Cloudflare R2 versioning and backups remain **disabled** (`P1-15`) so burned or expired ciphertext blobs are permanently unrecoverable.

---

## 2. Core Data Flows

All cryptographic formats, HKDF info strings, and AAD bindings are frozen in [`docs/PROTOCOL.md`](PROTOCOL.md).

### 2.1 Outbound Transfers (`magic_link`, `split_key_email`, `contact_drop`)
1. **Browser Encryption:** Generates 256-bit `MTK`, derives `metadataKey` and `payloadKey` (`HKDF-SHA-256`), encrypts `v1`/`v2` metadata, and optionally derives `pinAuthVerifier` + `pinKey` (PBKDF2 600k).
2. **Init (`POST /api/transfers/init`):** Inserts `transfers` row (`status = 'pending'`), pins `storage_org_id` if the associated matter/org uses BYOS, and returns presigned `PUT` URLs (`transfers/<uuid>/chunk-0...`).
3. **Direct Upload:** Browser streams 5 MiB `AES-256-GCM` chunks directly to MinIO/R2/BYOS via presigned `PUT` (resumable via `POST /api/transfers/[id]/resume`).
4. **Complete (`POST /api/transfers/[id]/complete`):** Verifies chunk manifests, activates transfer (`status = 'active'`), appends to `audit_events` hash chain, and enqueues webhooks/notifications. For `split_key_email`, `KeyA` stays in `#fragment` while `KeyB` is held transiently in `server_key_share` and released only after 6-digit OTP verification (`POST /otp/request` + `POST /reveal`).
5. **Bot-Proof Reveal (`GET /d/[id]` → `POST /api/transfers/[id]/reveal`):**
   - `GET /d/[id]` only renders the landing gate (`consumeFragmentKey` caches `#fragment` in RAM across Strict Mode mounts and scrubs the URL).
   - Human-triggered `POST /reveal` checks embargo (`available_at` → `425`), verifies OTP/PIN, atomically decrements download budget (`max_downloads`), returns presigned `GET` URLs, and on final download marks `status = 'burned'` with `burn_grace_until` followed by `POST /confirm-burn` object purge.
   - Large files stream-decrypt directly into a temporary Origin Private File System (OPFS) file inside a Web Worker (`worker-src 'self'`), wiped on save/close/unmount.

### 2.2 Inbound Encrypted Dropboxes (`/u/[id]`)
1. Sender creates a dropbox (`POST /api/dropboxes`) with optional `intake_schema_json`, `dropbox_checklist_slots`, `quorum_threshold` (`2..10`), `listed_on_portal`, and expiry reminders.
2. Client opens `/u/[id]` (accountless, PoW-protected `dropbox_init`, tenant-verified on custom domains), wraps `MTK` with ephemeral X25519 to the owner's active key (`personal`) or every active org member (`team` / Shamir `GF(256)` quorum shares in `transfer_key_envelopes`), and uploads chunks directly to S3/BYOS.
3. Sender unlocks local X25519 keys in `/app/dropboxes` (supporting historical `decrypt_only` key versions via `recipient_key_version`), or runs a `quorum_ceremonies` approval flow, and decrypts in RAM.

### 2.3 Ephemeral Bi-Directional Client Exchange Rooms (`/r/[id]#<roomKey>`)
1. Host generates `roomId` + 256-bit `roomKey` client-side, derives Knowledge-of-Key `access_verifier` (plus optional PBKDF2 PIN), wraps `roomKey` for host/team members (`room_key_envelopes`), and creates `exchange_rooms` (`POST /api/rooms`).
2. External guest opens `/r/[id]#<roomKey>` (retaining `#<roomKey>` across reloads per `P1-10`), solves `room_access` PoW, authenticates via `POST /api/rooms/[id]/access`, and receives a 30-minute stateless `X-Gateward-Room-Token`.
3. Host and guest post encrypted notes (`POST /items/note`) and 5 MiB chunked files (`POST /items/init` + presigned `PUT` + `POST /items/[itemId]/complete`) under per-item HKDF subkeys.

---

## 3. Background Worker (`scripts/worker.mjs`) & Job Queue

Gateward uses PostgreSQL (`background_jobs`) as a durable, lock-safe job queue consumed by `scripts/worker.mjs` (`npm run worker`, or `node scripts/worker.mjs --once` for single-pass execution):

- **Claiming Semantics:** `claimNextJobs()` recovers stale `running` locks older than **5 minutes**, then atomically claims due jobs via `FOR UPDATE SKIP LOCKED` and commits immediately before execution.
- **Retry & Dead-Lettering:** Failed jobs retry with bounded exponential backoff (`30s * 4^(attempt - 1)`, capped at `3600s`) up to `max_attempts` (default `5`), transitioning to `dead_letter` when exhausted. On dead-lettering, `email.send` payloads are scrubbed (`{}`) and `reminder.send` targets scrub `reminder_email` on `transfers`/`dropboxes`.
- **Supported Job Types (`src/lib/jobs/handlers.ts`):**
  1. `reaper.sweep` — Enqueued periodically (`WORKER_REAPER_INTERVAL_MS`, default `60s`) to purge expired/burned transfers, >1h orphaned `pending` uploads, expired/burned `exchange_rooms`, expired `pow_consumed_nonces`, `rate_limits`, `transfer_otps`, and single-use auth tokens.
  2. `webhooks.dispatch` — Enqueued periodically (`WORKER_WEBHOOKS_INTERVAL_MS`, default `15s`) to deliver pending/due `webhook_deliveries` with SSRF DNS/IP validation (`assertSafeWebhookTarget`) and HMAC-SHA-256 signatures.
  3. `email.send` — Asynchronous SMTP delivery with PII-scrubbed error logs.
  4. `reminder.send` — Dispatches due 6h/24h pre-expiry reminders and immediately scrubs `reminder_email` once sent.
- **Worker Config (`WORKER_*`):** `WORKER_POLL_INTERVAL_MS` (`2000`), `WORKER_REAPER_INTERVAL_MS` (`60000`), `WORKER_WEBHOOKS_INTERVAL_MS` (`15000`), `WORKER_BATCH_LIMIT` (`20`).

---

## 4. Three-Layer Deletion, Request Proxy & Observability

### Three-Layer Deletion Strategy
1. **Layer 1 — Lazy Read Enforcement:** `POST /reveal` and room access endpoints reject expired/burned records immediately (`410`) and trigger cleanup.
2. **Layer 2 — Manual Kill Switch:** Revoking a transfer, burning a room, revoking a batch, or cascade-burning a matter immediately marks rows burned and deletes S3/BYOS objects.
3. **Layer 3 — Worker Reaper + R2 32-Day Lifecycle:** `reaper.sweep` (plus `POST /api/internal/reaper` via `CRON_SECRET`) reconciles all unpurged storage; a **32-day Cloudflare R2 Object Lifecycle Rule** serves as an infrastructure backstop beyond the 30-day Pro/Team max TTL.

### Edge Proxy (`src/proxy.ts`) & Observability
- **`src/proxy.ts`:** Strips spoofed custom-domain headers, resolves verified tenant domains (`org_custom_domains` via bounded 30s / 500-entry LRU cache), generates per-request CSP nonces, and attaches strict security headers.
- **Health & Metrics:** `GET /api/health` checks Postgres connectivity; `GET /api/internal/metrics` (`CRON_SECRET`-authenticated) exports queue depth, dead-letter counts, and operational metrics without PII or transfer IDs.

---

## 5. Repository Structure

```text
gateward/
├── AGENTS.md                   # Repository agent rules & verification gate
├── docker-compose.yml          # PostgreSQL 18, MinIO, Mailpit
├── bin/gateward.mjs            # CLI entrypoint (`gateward`)
├── docs/                       # PROTOCOL.md (wire spec), 01–06 specs, DEVELOPMENT-LOG.md
├── e2e/                        # 5 Playwright real-browser specs + CSP/console fixtures
├── migrations/                 # 0001_initial_schema.sql .. 0020_compliance_and_multi_attestation.sql
├── scripts/                    # migrate.mjs, worker.mjs, e2e-verify.mjs, run-playwright-dev.mjs
└── src/
    ├── proxy.ts                # CSP nonce, security headers, custom-domain tenant proxy
    ├── cli/                    # CLI modules & tests
    ├── components/             # Crisp Light UI & feature consoles (audit, billing, contacts, dashboard, developer, dropbox, legal, marketing, matters, portal, reveal, rooms, send, settings, shared, team, templates, ui)
    ├── app/                    # 43 page.tsx routes ((public), (auth), app/*, d/[id], u/[id], r/[id], p/[slug]) + 120 api/**/route.ts handlers
    └── lib/                    # 28 domain modules (audit, auth, batches, billing, contacts, crypto, db, dropboxes, email, entitlements, jobs, matters, observability, orgs, preview, privacy, qr, receipts, reminders, rooms, security, settings, storage, templates, transfers, ui, verify, webhooks)
```
