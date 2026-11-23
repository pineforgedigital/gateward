# Gateward — System Architecture & Data Flow

- **Document:** `04-ARCHITECTURE.md`
- **Version:** 1.0
- **Scope:** Infrastructure topology, local-to-production parity, sequence flows for Outbound Magic Links and Inbound Dropboxes, presigned storage rules, and background cleanup jobs.

---

## 1. High-Level Topology (Local Dev vs. Production)

Gateward is designed so that local development mirrors production with zero paid SaaS dependencies. Switching from local Docker to production requires changing only environment variables.

| Layer | Local Development (Docker) | Production (`gateward.dev`) | Purpose |
| :--- | :--- | :--- | :--- |
| **Web & API** | Next.js (App Router, TypeScript) | Vercel (DNS-Only via Cloudflare) | Frontend UI, Auth, presigned URL generation, metadata & audit API |
| **Database** | PostgreSQL 18 (Docker) | Managed PostgreSQL (Supabase / Neon) | Users, transfer metadata, dropboxes, TTLs, burn counters, audit logs |
| **Object Storage** | MinIO (Docker, S3-compatible) | Cloudflare R2 (Zero Egress) | Stores opaque encrypted 5 MiB ciphertext chunks |
| **DNS & Edge** | `localhost:3000` | Cloudflare DNS (Grey Cloud → Vercel) | DNS management, email security records (SPF/DKIM/DMARC) |

### Critical Storage Endpoint Note (R2 Presigned URLs)
- Cloudflare R2 presigned URLs work exclusively against the S3 API endpoint (`https://<account_id>.r2.cloudflarestorage.com`), **not** custom domains.
- Both MinIO (dev) and R2 (prod) buckets must be **private** (no public read access) and configured with strict **CORS policies** allowing only `PUT` and `GET` from `https://gateward.dev` (and `http://localhost:3000` in dev) with `Content-Type` allowed.
- CSP `connect-src` must explicitly allow `http://localhost:9000` in dev and `https://<account_id>.r2.cloudflarestorage.com` in prod.

---

## 2. Core Data Flows

### 2.1 Outbound Accountless Magic Link (Upload & Reveal)

**Phase A: Sender Upload**
1. **Browser:** Generates random 256-bit `MTK`, derives `metadataKey` and `payloadKey` via HKDF, and encrypts file metadata (filename, MIME type, chunk count) with AES-256-GCM.
2. **Browser → API (`POST /api/transfers/init`):** Sends `encrypted_metadata`, `chunk_count`, `total_size_bytes`, `ttl_seconds` (default 86400; range 3600–604800), `burn_after_view` flag, and optional `pin_auth_verifier`.
3. **API → Postgres:** Inserts `transfers` row with `status = 'pending'`.
4. **API → Browser:** Returns `transfer_uuid` and short-lived (10-minute) S3 presigned `PUT` URLs for each chunk (`transfers/<uuid>/chunk-0`, `chunk-1`, ...).
5. **Browser → MinIO/R2:** Encrypts each 5 MiB chunk sequentially in RAM and uploads directly via presigned `PUT` (server never touches file bytes).
6. **Browser → API (`POST /api/transfers/[id]/complete`):** Marks transfer `status = 'active'` and logs `created` in `audit_events`.
7. **Browser:** Displays shareable URL `https://gateward.dev/d/<uuid>#<base64url_MTK>`.

**Phase B: Accountless Recipient Reveal (Bot-Proof)**
1. **Recipient → Web (`GET /d/[id]`):** Server returns a neutral landing page (does **not** return ciphertext or increment download counters, preventing Slack/email link-preview bots from burning the secret).
2. **Browser:** Reads `#<base64url_MTK>` into RAM and immediately strips it from the address bar via `history.replaceState`.
3. **Recipient:** Clicks **"Reveal Secret / Download"** (and enters optional PIN if required).
4. **Browser → API (`POST /api/transfers/[id]/reveal`):**
   - API checks `status === 'active'`, `expires_at > NOW()`, and verifies optional PIN (auto-burning on 5th failed attempt).
   - API atomically increments `download_count`. If `burn_after_view === true`, API marks `status = 'burned'` immediately.
   - API returns `encrypted_metadata` and short-lived (5-minute) presigned `GET` URLs for the chunks.
5. **Browser → MinIO/R2:** Fetches chunks sequentially, decrypts in RAM using `payloadKey`, verifies AAD (`transfer_uuid || chunkIndex || isLastChunk`), and streams the decrypted file to disk (or displays the secret).
6. **Cleanup:** If `burn_after_view === true`, API triggers asynchronous deletion of the R2/MinIO objects once the short-lived download window closes (or via explicit `POST /api/transfers/[id]/confirm-burn` + reaper fallback).

---

### 2.2 Inbound Encrypted Dropbox ("Request a File")

1. **Sender (`POST /api/dropboxes`):** Creates a dropbox with an expiration date and max size limit. Server returns `https://gateward.dev/u/<dropbox_id>`.
2. **Client (`GET /u/[id]`):** Loads the upload page (no account required) along with the sender's **X25519 Public Key** (`sender.pubKey`).
3. **Client Browser:** Generates an ephemeral X25519 keypair (`ephPub`, `ephPriv`) and a random `MTK`. Encrypts the file chunks with `MTK`, wraps `MTK` using `X25519(ephPriv, sender.pubKey)`, and discards `ephPriv` and `MTK`.
4. **Client Browser → API → MinIO/R2:** Requests presigned `PUT` URLs, uploads encrypted chunks, and submits `ephPub`, `wrapped_MTK`, and `encrypted_metadata`.
5. **Sender Dashboard:** Sender sees the new inbound transfer (default 24h–7d TTL), unlocks their local X25519 `privKey`, unwraps `MTK`, and decrypts the client's files in-browser.

---

## 3. Expiration, Kill Switch & Orphan Cleanup

Gateward uses a **three-layer deletion strategy** so no ciphertext ever outlives its TTL:

1. **Layer 1 — Lazy Read Enforcement (Instant):** Every `POST /reveal` endpoint checks `expires_at <= NOW()` and `status !== 'active'`. Expired transfers are rejected immediately with `410 Gone`, and the API fires an async delete to MinIO/R2.
2. **Layer 2 — Manual Kill Switch (Instant):** Clicking **Revoke / Burn Now** in `/app` sets `status = 'burned'` in Postgres and immediately issues `DeleteObjects` to MinIO/R2.
3. **Layer 3 — Scheduled Reaper Job + Storage Lifecycle (Safety Net):**
   - A scheduled cron endpoint (`POST /api/internal/reaper`, authenticated via a secret `CRON_SECRET` header) runs periodically to:
     - Purge `pending` transfers older than **1 hour** (orphaned uploads from closed browser tabs).
     - Purge all `expired` or `burned` transfers whose storage objects haven't been wiped yet.
   - **Hard Storage Backstop:** Configure a **Cloudflare R2 Object Lifecycle Rule** to automatically delete *any* object in the bucket after **8 days**, guaranteeing zero orphaned blobs can survive indefinitely even if the reaper job fails.

---

## 4. Repository Structure (Next.js App Router)

```text
gateward/
├── AGENTS.md                   # Antigravity IDE agent constitution
├── docker-compose.yml          # Local PostgreSQL 18 + MinIO
├── docs/                       # 01-PRD through 06-SITEMAP-UI
└── src/
    ├── app/
    │   ├── (public)/           # /, /security, /legal/*
    │   ├── (auth)/             # /login, /signup, /recovery
    │   ├── app/                # Authenticated sender dashboard (/app/*)
    │   ├── d/[id]/             # Accountless outbound reveal page
    │   ├── u/[id]/             # Accountless inbound dropbox upload page
    │   └── api/                # REST endpoints & /api/internal/reaper
    ├── lib/
    │   ├── crypto/             # Native Web Crypto API (AES-GCM, HKDF, X25519)
    │   ├── db/                 # Postgres client & schema migrations
    │   ├── storage/            # S3 presigned URL & DeleteObjects client
    │   └── security/           # Rate limiting, CSP nonce, IP HMAC hashing
    └── proxy.ts                # Per-request CSP nonce & security headers