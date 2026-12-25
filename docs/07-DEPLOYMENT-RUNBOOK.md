# Gateward — Production Deployment & Operations Runbook

> **Applies to:** `gateward.dev` (Pineforge Digital LLC)
> **Last updated:** 2026-11-30 (M27)

This runbook documents Gateward's locked-in production topology, provisioning steps, key-rotation procedures, observability/alerting thresholds, incident response, and pre-launch security checklist.

---

## 1. Locked-In Production Stack

| Component | Service / Configuration | Notes |
| :--- | :--- | :--- |
| **Web Runtime** | **Railway** (Docker standalone from `Dockerfile`) | Next.js 16 `server.js` listening on `$PORT` / `0.0.0.0`, `preDeployCommand: npm run db:migrate`, healthcheck `/api/health` |
| **Background Worker** | **Railway** (same `Dockerfile`, separate service) | Custom start command `node scripts/worker.mjs` (zero public domain/port; runs `SKIP LOCKED` reaper, webhooks, emails, reminders) |
| **PostgreSQL** | **Supabase PostgreSQL** (Shared Pooler **Session Mode**, port `5432`) | IPv4-compatible session pooler (`*.pooler.supabase.com:5432/postgres?...`) supporting `pg_advisory_xact_lock` & `db:migrate`; 7-day rolling metadata-only backups |
| **Object Storage** | **Cloudflare R2** | Private non-public bucket, **versioning disabled**, zero backups, strict CORS for `https://gateward.dev`, 32-day incomplete-multipart/orphan fail-safe lifecycle rule |
| **Transactional Email** | **Resend HTTPS API** (primary via `RESEND_API_KEY`) with SMTP fallback (`smtp.resend.com`) | Primary uses HTTPS `443` (works on hosts blocking outbound SMTP); fallback uses port `465` (`SMTP_SECURE=true`) or `587` (`SMTP_SECURE=false`), sending as `Gateward <noreply@gateward.dev>` |
| **Human Inboxes** | 3 monitored mailboxes | `support@gateward.dev` (support/billing/extension store), `security@gateward.dev` (disclosures/DMARC/abuse), `contact@gateward.dev` (founder & initial `OPERATOR_EMAILS`) |
| **Billing** | **Stripe Live Mode** | Webhook endpoint `https://gateward.dev/api/billing/webhooks/stripe` |

> **Important Railway convention:** Configure both Railway services directly in the Railway dashboard from the root `Dockerfile`. Do **not** commit a legacy `railway.json` or `railway.toml`.

---

## 2. Step-by-Step Infrastructure Provisioning

### 2.1 Supabase PostgreSQL (Shared Pooler Session Mode — Port `5432`)

1. Create a Supabase project in the same region as your Railway deployment (e.g., `us-east-1`).
2. Under **Connect → Connection String → Method: Session Pooler** (IPv4 compatible, port **`5432`**):
   - Copy the `*.pooler.supabase.com:5432/postgres` URI.
   - Do **not** use Transaction Pooler port `6543`: Gateward uses `pg_advisory_xact_lock` in `src/lib/security/rate-limit.ts` and transactional DDL in `scripts/migrate.mjs`, which require Session Mode (`5432`).
3. Configure TLS:
   - **Recommended:** Download Supabase's root CA certificate, store it in `DATABASE_SSL_CA` (raw PEM or base64-encoded PEM), and append `?sslmode=verify-full` to `DATABASE_URL`.
   - **Alternative:** Append `?sslmode=require&uselibpqcompat=true` to `DATABASE_URL` when no custom CA env var is supplied.
4. Enable **7-day rolling automated backups** in Supabase (metadata only — PostgreSQL stores zero plaintext files, filenames, secrets, or decryption keys).

### 2.2 Cloudflare R2 (Zero-Backup Ephemeral Ciphertext Bucket)

1. Create a private R2 bucket (for example `gateward-prod-transfers`) in Cloudflare R2.
2. **Verify public access is OFF:** Keep `r2.dev` public subdomain **disabled** and attach zero custom public bucket domains. All uploads/downloads use short-lived S3v4 presigned URLs.
3. **Verify Object Versioning is DISABLED:** Ciphertext chunks must never outlive burn or expiration (locked `P1-15` decision).
4. **Configure Bucket CORS Policy** (R2 Bucket → Settings → CORS Policy):

```json
[
  {
    "AllowedOrigins": [
      "https://gateward.dev"
    ],
    "AllowedMethods": [
      "PUT",
      "GET",
      "HEAD"
    ],
    "AllowedHeaders": [
      "Content-Type",
      "Content-Length"
    ],
    "ExposeHeaders": [
      "ETag"
    ],
    "MaxAgeSeconds": 3600
  }
]
```

> If your organization customers use custom domains (`https://docs.clientfirm.com`) against Gateward's default bucket rather than BYOS, include only explicitly verified origins as needed, or prefer BYOS buckets with customer-controlled CORS.

5. **Configure Fail-Safe Lifecycle Rule** (defense-in-depth behind Gateward's 60-second reaper):
   - Abort incomplete multipart uploads after **1 day**.
   - Expire objects globally after **32 days** (2 days beyond Gateward's 30-day Pro/Team maximum TTL) so even a catastrophic worker outage can never leave ciphertext stranded indefinitely.
6. Create a scoped R2 API Token with **Object Read & Write** restricted solely to `gateward-prod-transfers` and record:
   - `S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com`
   - `S3_PUBLIC_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com`
   - `S3_REGION=auto`
   - `S3_BUCKET=gateward-prod-transfers`
   - `S3_FORCE_PATH_STYLE=false`
   - `S3_ACCESS_KEY_ID` & `S3_SECRET_ACCESS_KEY`

### 2.3 Resend Transactional SMTP & 3 Paid Inboxes

1. **Sending domain in Resend:**
   - Verify `mail.gateward.dev` (recommended subdomain to isolate transactional sender reputation) or root `gateward.dev` in Resend.
   - Publish the DKIM `TXT` and SPF `MX`/`TXT` DNS records Resend provides.
   - Publish a DMARC record on `_dmarc.gateward.dev`:
     ```text
     v=DMARC1; p=quarantine; rua=mailto:security@gateward.dev; fo=1; adkim=s; aspf=s
     ```
2. **Create a domain-scoped Resend API key** with **Sending access** only (do not use a full-access key).
3. **Configure SMTP env vars** (no paid mailbox is needed for `noreply@gateward.dev`):
   - **Implicit TLS (recommended):**
     ```env
     SMTP_HOST=smtp.resend.com
     SMTP_PORT=465
     SMTP_SECURE=true
     SMTP_USER=resend
     SMTP_PASS=re_your_domain_scoped_sending_key
     SMTP_FROM="Gateward <noreply@gateward.dev>"
     ```
   - **STARTTLS alternative:** `SMTP_PORT=587` and `SMTP_SECURE=false` (`src/lib/email/mailer.ts` enforces `requireTLS: true` automatically on port `587` for non-loopback hosts).
4. **Provision 3 human-monitored inboxes** on your mail host:
   - `support@gateward.dev` — customer support, billing inquiries, browser extension store contact.
   - `security@gateward.dev` — `/.well-known/security.txt`, DMARC aggregate/failure reports, abuse escalations.
   - `contact@gateward.dev` — founder inbox and initial verified account in `OPERATOR_EMAILS`.

### 2.4 Stripe Live Mode Setup

1. Create **Gateward Pro** and **Gateward Team** recurring prices in Stripe Live Mode.
2. In Stripe Developers → Webhooks → Add endpoint:
   - **Endpoint URL:** `https://gateward.dev/api/billing/webhooks/stripe`
   - **Events to listen to:**
     - `checkout.session.completed`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
3. Set in production env:
   - `ENABLE_DEV_BILLING_SIMULATOR=false`
   - `STRIPE_SECRET_KEY=sk_live_...`
   - `STRIPE_PRICE_PRO=price_...`
   - `STRIPE_PRICE_TEAM=price_...`
   - `STRIPE_WEBHOOK_SECRET=whsec_...`

### 2.5 Generating Production Cryptographic Secrets

Generate a **unique** 32-byte (64-hex-char) secret for each domain-separated variable — never reuse the same string across variables:

```bash
# Run 5 times to generate 5 distinct secrets:
openssl rand -hex 32  # -> IP_HASH_PEPPER
openssl rand -hex 32  # -> CRON_SECRET
openssl rand -hex 32  # -> WEBHOOK_SECRET_ENCRYPTION_KEY
openssl rand -hex 32  # -> BYOS_CREDENTIAL_ENCRYPTION_KEY
openssl rand -hex 32  # -> POW_HMAC_SECRET
```

Generate the Ed25519 receipt signing private key (Base64URL-encoded PKCS#8 DER) and inspect its public key:

```bash
node -e '
const { generateKeyPairSync } = require("node:crypto");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const privB64u = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");
const pubSpkiB64u = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
console.log("RECEIPT_SIGNING_PRIVATE_KEY=" + privB64u);
console.log("PUBLIC_KEY_SPKI_BACKUP=" + pubSpkiB64u);
'
```

Store `PUBLIC_KEY_SPKI_BACKUP` in your team password manager so you have it ready if you ever rotate keys later.

### 2.6 Railway Services Setup (Dashboard)

Create one Railway project linked to the GitHub repository with two services sharing the root `Dockerfile`:

1. **Service 1 — `gateward-web`:**
   - **Builder:** `Dockerfile`
   - **Pre-Deploy Command:** `npm run db:migrate`
   - **Start Command:** default `CMD ["node", "server.js"]` (honors Railway's injected `PORT` and `HOSTNAME=0.0.0.0`)
   - **Healthcheck Path:** `/api/health` (timeout `10s`)
   - **Public Networking:** Attach custom domain `gateward.dev` (TLS 1.3 enforced).
   - **Shared Environment Variables:** Set all production variables from `.env.example` (`NODE_ENV=production`, `NEXT_PUBLIC_APP_URL=https://gateward.dev`, `POW_DIFFICULTY_BITS=16`, `OPERATOR_EMAILS=contact@gateward.dev`, all `ENABLE_DEV_*` and `ALLOW_DEV_*` flags set to `false`).
2. **Service 2 — `gateward-worker`:**
   - **Builder:** Same `Dockerfile`
   - **Start Command:** `node scripts/worker.mjs`
   - **Public Networking:** **None** (no public domain or port exposed).
   - **Shared Environment Variables:** Share the exact same Railway variable group as `gateward-web` (must have `DATABASE_URL`, `DATABASE_POOL_MAX=3`, `S3_*`, `RESEND_API_KEY` / `SMTP_*`, `IP_HASH_PEPPER`, `CRON_SECRET`, `WEBHOOK_SECRET_ENCRYPTION_KEY`, `BYOS_CREDENTIAL_ENCRYPTION_KEY`, `RECEIPT_SIGNING_PRIVATE_KEY`, `POW_HMAC_SECRET`, `NEXT_PUBLIC_APP_URL`).
3. **Preflight Check Before Going Live:**
   Run the built-in validator against your production environment (or locally via Railway CLI `railway run`):
   ```bash
   NODE_ENV=production npm run env:check -- --strict
   ```
   Confirm `[env:check] Production validation PASSED` with `0` errors. Both `server.js` (`src/instrumentation.ts`) and `scripts/worker.mjs` also fail fast on boot if any required production invariant is violated.

---

## 3. Key Rotation Runbooks (`P1-13`)

### 3.1 Ed25519 Receipt Signing Key Rotation (Zero-Downtime Dual-Key Rollover)

Gateward signs `gateward-receipt-v1`, `gateward-room-receipt-v1`, `gateward-attestation-v1`, and `gateward-compliance-pack-v1` envelopes with `RECEIPT_SIGNING_PRIVATE_KEY` and publishes trusted public keys at `/.well-known/receipt-keys` (`/api/well-known/receipt-keys`).

1. **Record the current public key** before rotating:
   ```bash
   curl -fsSL https://gateward.dev/.well-known/receipt-keys
   ```
   Copy the current active `public_key_spki` (or `public_key_raw`).
2. **Generate a new Ed25519 key pair** using the `node -e` snippet in Section 2.5.
3. **Update Railway shared environment variables atomically:**
   - Set `RECEIPT_SIGNING_PRIVATE_KEY` to the **new** Base64URL PKCS#8 private key.
   - Set `RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS` to the **old** `public_key_spki` (comma-separated if retaining multiple retired keys across sequential rotations).
4. **Redeploy `gateward-web` and `gateward-worker`.**
5. **Verify rollover:**
   ```bash
   curl -fsSL https://gateward.dev/.well-known/receipt-keys
   ```
   Confirm `keys[0]` has `"status": "active"` with the new `key_id`, and `keys[1]` has `"status": "retired"` with the old `key_id`. New receipts are signed by the new key while `/verify` and external auditors can continue verifying historical receipts against `/.well-known/receipt-keys`.
6. **Retirement:** Keep the retired public key in `RECEIPT_SIGNING_PREVIOUS_PUBLIC_KEYS` for at least your compliance retention window (or indefinitely, as publishing retired public keys carries zero secret risk).

### 3.2 Webhook & BYOS Master Key Rotation (`*_PREVIOUS` Zero-Downtime Rollover)

Both `webhooks.secret_ciphertext` (`WEBHOOK_SECRET_ENCRYPTION_KEY`) and `org_storage_configs.encrypted_*` (`BYOS_CREDENTIAL_ENCRYPTION_KEY`) support decrypt-only fallback via `*_PREVIOUS` env vars while encrypting all new writes with the active primary key.

1. Generate a new 32-byte hex key: `openssl rand -hex 32`.
2. In Railway shared variables:
   - Copy the **current** `WEBHOOK_SECRET_ENCRYPTION_KEY` (or `BYOS_CREDENTIAL_ENCRYPTION_KEY`) into `WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS` (or `BYOS_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS`).
   - Replace the primary env var with the **new** 64-hex-char key.
3. Redeploy `gateward-web` and `gateward-worker`. Existing rows continue decrypting seamlessly via `*_PREVIOUS`.
4. **Re-encrypt existing rows** in a one-off Railway shell (`railway run node -e ...`) that reads each row via `decryptWebhookSecret` / `decryptByosCredential` and writes back via `encryptWebhookSecret` / `encryptByosCredential` inside a transaction.
5. Once all rows are re-encrypted under the new primary key, remove `*_PREVIOUS` and redeploy.

### 3.3 `IP_HASH_PEPPER`, `POW_HMAC_SECRET`, and `CRON_SECRET` Rotation

- **`CRON_SECRET`:**
  1. Generate a new 32-byte hex secret.
  2. Update `CRON_SECRET` in Railway + your Prometheus/uptime scraper Authorization header simultaneously, then redeploy.
- **`POW_HMAC_SECRET`:**
  1. Generate a new 32-byte hex secret and update `POW_HMAC_SECRET`.
  2. Impact: In-flight PoW challenges (5-minute TTL) return `403 POW_INVALID`, and the client browser automatically fetches a fresh challenge on retry.
- **`IP_HASH_PEPPER`:**
  1. Generate a new 32-byte hex secret and update `IP_HASH_PEPPER`.
  2. Impact: Existing `rate_limits` buckets reset cleanly over their sliding window (max 1 hour), and future `audit_events.ip_hash` digests use the new pepper while historical hashes remain intact. Note: active `transfer_otps` / recipient email hashes created under the previous pepper cannot match after rotation — rotate during a low-traffic maintenance window.

---

## 4. Observability, Alerting & Rate-Limit Scaling (`P1-14`, `P1-18`)

### 4.1 Health & Prometheus Metrics Endpoints

- **Liveness / Readiness:** `GET /api/health` (unauthenticated, bounded 3s Postgres `SELECT 1` + 4s R2 `HeadBucket`, returns `200` `{"status":"ok","checks":{"db":"ok","storage":"ok"}}` or `503` `degraded` with zero stack traces or credentials).
- **Prometheus Scrape:** `GET /api/internal/metrics` with `Authorization: Bearer <CRON_SECRET>` (scrape every `30s`–`60s`). Exposed gauges (zero PII, zero UUIDs, zero filenames):
  - `gateward_transfers_total{status="pending|active|expired|burned"}`
  - `gateward_background_jobs_total{status="pending|running|completed|failed|dead_letter"}`
  - `gateward_webhook_deliveries_total{status="pending|delivered|failed|dead_letter"}`
  - `gateward_custom_domains_total{status="pending|verified"}`
  - `gateward_organizations_total`
  - `gateward_process_uptime_seconds`

### 4.2 Recommended Alert Thresholds

| Signal | Source | Threshold / Condition | Action |
| :--- | :--- | :--- | :--- |
| **Healthcheck down** | `/api/health` | Non-200 for `>= 2` consecutive checks (60s) | Page on-call; check Railway logs, Supabase pooler, and R2 status |
| **Worker dead-letter jobs** | `gateward_background_jobs_total{status="dead_letter"}` | `> 0` | Inspect `background_jobs` (`last_error`), fix cause, requeue (Section 5.2) |
| **Reaper lag / pending backlog** | `gateward_background_jobs_total{status="pending"}` or SQL `COUNT(*) FROM transfers WHERE status IN ('expired','burned') AND storage_purged_at IS NULL AND updated_at < NOW() - INTERVAL '15 minutes'` | `> 0` for 15 minutes | Verify `gateward-worker` is running and R2 credentials are valid |
| **HTTP 5xx spike** | Railway HTTP edge logs | `> 1%` of requests over 5 minutes | Inspect Railway `gateward-web` logs (no plaintext/keys logged) |
| **Rate-limit spike** | HTTP `429` count in edge logs | Sudden `> 10x` baseline on `/reveal`, `/api/security/pow-challenge`, `/u/*`, `/r/*` | Check for scraping/DoS; raise `POW_DIFFICULTY_BITS` (`16` → `18`) if needed |
| **Storage growth** | Cloudflare R2 bucket metrics | Unexpected rapid growth relative to active transfer count | Check reaper health + confirm 32-day R2 lifecycle rule is active |

### 4.3 Rate-Limit Reaping & Hot-Path Load Testing (`P1-18`)

- **Automatic Reaping Confirmed:** `runReaperSweep()` (`src/lib/jobs/handlers.ts`) runs every `WORKER_REAPER_INTERVAL_MS` (`60000ms` default) via `gateward-worker` and executes `DELETE FROM rate_limits WHERE expires_at <= NOW()` alongside `pow_consumed_nonces` and `transfer_otps` cleanup.
- **Pre-Launch Staging Load-Test Targets:** Before heavy marketing campaigns, run a staging load test (k6 or Autocannon) against the 4 public hot paths while monitoring Postgres `pg_stat_activity` and p95 latency:
  1. `GET /api/transfers/[id]/info` (`RATE_LIMITS.transferInfo`, 60/min)
  2. `POST /api/transfers/[id]/reveal` (`RATE_LIMITS.reveal`, 10/min)
  3. `GET /api/security/pow-challenge` (`RATE_LIMITS.powChallengeIp`, 120/min)
  4. `GET /api/dropboxes/[id]/public` & `GET /api/rooms/[id]/info` (`120/min`)
- Target: p95 `< 150ms` under 50 concurrent virtual users with zero lock starvation on `pg_advisory_xact_lock(hashtext(bucket_key))`.

---

## 5. Incident Response & Recovery

### 5.1 Emergency Abuse Triage & Operator Sentinel (`/operator`)

1. Sign in to `https://gateward.dev/login` using an email listed in `OPERATOR_EMAILS` (`contact@gateward.dev`) whose `email_verified_at` is non-null. (Bearer API keys are strictly rejected on `/api/operator/*`.)
2. Navigate to **`/operator`**, complete the 30-minute operator unlock (and 10-minute step-up verification when performing takedowns or switching Sentinel rules to `enforce`).
3. Review pending `abuse_reports` (`target_kind`, `target_id`, `reason`, redacted reporter notes — zero `#fragment` keys or plaintext ever stored).
4. Execute **Burn / Takedown** by ID if AUP-violating; Gateward immediately burns the resource, purges R2 ciphertext chunks, clears envelopes, records `operator.resource_takedown` in `governance_audit_events`, and resolves the report.

### 5.2 Dead-Letter Background Job Recovery

Inspect `dead_letter` jobs in Supabase SQL Editor or `psql` (zero secrets/plaintext in `payload_json`):

```sql
SELECT id, job_type, attempts, max_attempts, last_error, created_at, updated_at
FROM background_jobs
WHERE status = 'dead_letter'
ORDER BY updated_at DESC
LIMIT 50;
```

After resolving the underlying outage (e.g., temporary SMTP outage), requeue safely:

```sql
UPDATE background_jobs
SET status = 'pending',
    attempts = 0,
    run_at = NOW(),
    last_error = NULL,
    updated_at = NOW()
WHERE status = 'dead_letter'
  AND id = '<job-uuid>';
```

### 5.3 Backups vs. Ephemerality & Quarterly Restore Drill (`P1-15`)

- **Object Storage (Cloudflare R2):** Intentionally **zero backups and zero versioning**. Burned/expired ciphertext cannot be recovered.
- **Database (PostgreSQL):** 7-day rolling Supabase backups plus nightly encrypted `GWBK` snapshots to an isolated R2 bucket via [`.github/workflows/db-backup.yml`](../.github/workflows/db-backup.yml). See [`docs/BACKUP-RESTORE.md`](BACKUP-RESTORE.md) for setup and decrypt/restore commands.
- **Quarterly Restore Drill (15 min):**
  1. Restore the latest Supabase backup to a temporary staging branch/project.
  2. Run `npm run db:migrate` against the restored DB and verify `0` pending migrations and row integrity (`SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM transfers;`).
  3. Point a staging container briefly at the restored DB + run `GET /api/health` (DB check `ok`), then destroy the temporary restore instance.

---

## 6. Pre-Launch Security Checklist

Complete and check off every item before opening public traffic on `gateward.dev`:

- [ ] `NODE_ENV=production npm run env:check -- --strict` passes with `0` errors and `0` unexpected warnings.
- [ ] All 4 dev-only flags (`ENABLE_DEV_BILLING_SIMULATOR`, `ALLOW_DEV_LOOPBACK_WEBHOOKS`, `ALLOW_DEV_LOOPBACK_STORAGE`, `ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE`) are `false` in Railway.
- [ ] `POW_DIFFICULTY_BITS=16` and `POW_HMAC_SECRET` is a unique 64-hex-char secret.
- [ ] `DATABASE_URL` uses Supabase Shared Pooler **Session Mode (port `5432`)** with TLS (`?sslmode=verify-full` + `DATABASE_SSL_CA` or `?sslmode=require&uselibpqcompat=true`).
- [ ] Cloudflare R2 bucket has **public access OFF**, **versioning DISABLED**, strict CORS (`https://gateward.dev` only), and 32-day fail-safe expiration lifecycle rule active.
- [ ] Resend SMTP verified (`mail.gateward.dev` or `gateward.dev`), SPF/DKIM/DMARC `p=quarantine` live, and test password-reset/verification email delivered cleanly.
- [ ] `support@gateward.dev`, `security@gateward.dev`, and `contact@gateward.dev` inboxes live and tested; `contact@gateward.dev` verified in DB and listed in `OPERATOR_EMAILS`.
- [ ] Stripe live prices + webhook `https://gateward.dev/api/billing/webhooks/stripe` tested end-to-end with a real `$1` / live checkout test or Stripe webhook ping.
- [ ] Verify live response headers on `https://gateward.dev`:
  ```bash
  curl -fsSI https://gateward.dev | grep -iE 'content-security-policy|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy'
  ```
  Confirm `default-src 'none'`, per-request `'nonce-...'`, `upgrade-insecure-requests`, and `Strict-Transport-Security`.
- [ ] Verify well-known endpoints:
  - `curl -fsSL https://gateward.dev/.well-known/security.txt` returns `Contact: mailto:security@gateward.dev`
  - `curl -fsSL https://gateward.dev/.well-known/receipt-keys` returns `{"keys":[{"key_id":"gw-ed25519-...","status":"active",...}]}`
  - `curl -fsSL https://gateward.dev/api/health` returns `200` `{"status":"ok","checks":{"db":"ok","storage":"ok"},...}`
- [ ] Confirm `gateward-worker` is running (`[gateward-worker] started ...`) and `reaper.sweep` completes without errors.
- [ ] Complete initial backup restore drill (Section 5.3) and external security (`P1-16`) + legal (`P1-17`) sign-offs.
