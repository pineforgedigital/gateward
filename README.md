# Gateward (`gateward.dev`)

Standalone, zero-knowledge encrypted file transfer, secret handoff, inbound client dropbox, and ephemeral exchange room platform — built by **Pineforge Digital LLC**.

Gateward is designed as an **ephemeral armored truck**, not a password manager or permanent cloud drive:
- All encryption, decryption, key derivation, and key wrapping happen strictly inside the browser via the native **Web Crypto API** (`crypto.subtle`).
- Plaintext files, filenames, secrets, matter titles, and decryption keys never reach Gateward servers.
- Every payload auto-expires on schedule (default 24 hours; configurable from Burn After Viewing or 1 hour up to 7 days on Free / 30 days on Pro & Team).
- Recipients, dropbox uploaders, and exchange room guests require **zero accounts**.
- **Scope boundary:** Gateward is not a persistent password vault and is not intended for HIPAA/PHI workloads.

---

## Tech Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript (strict mode)
- **Styling:** Tailwind CSS v4 with the **Crisp Light** design system (`#F7F9FC` canvas, `#FFFFFF` cards, `#0A2540` primary ink, `#4F46E5` Indigo accent)
- **Database:** PostgreSQL 18 (`pg`, 46 idempotent migrations in `migrations/` synced with 60 tables in `src/lib/db/schema.sql`)
- **Object Storage:** MinIO (local Docker dev), Cloudflare R2 (production), or organization BYOS S3/R2 buckets via presigned URLs (`@aws-sdk/client-s3`)
- **Email:** Resend HTTPS API (primary when `RESEND_API_KEY` is set) with standard SMTP fallback via `nodemailer` (Mailpit in local dev)
- **Authentication:** WebAuthn Passkeys (with optional PRF biometric vault unlock) and PBKDF2-600k split-key password authentication
- **Testing:** Vitest (unit + frozen wire golden vectors + static security audit), Node E2E verification (`scripts/e2e-verify.mjs`), and Playwright real-browser smoke suite (`e2e/*.spec.ts` in both `next start` and `next dev` React Strict Mode)

---

## Local Development Setup

### Prerequisites
- Node.js 22+ and npm
- Docker & Docker Compose (for local PostgreSQL 18, MinIO, and Mailpit)

### 1. Configure Environment Variables

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Key environment variables in [`.env.example`](.env.example):
- **Database:** `DATABASE_URL` (`postgresql://gateward:gateward_dev_password@localhost:5432/gateward`)
- **Object Storage (MinIO dev / R2 prod):** `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`
- **SMTP (Mailpit dev):** `SMTP_HOST`, `SMTP_PORT` (`1025`), `SMTP_SECURE`, `SMTP_FROM`
- **Security & Crypto Secrets:** `IP_HASH_PEPPER`, `CRON_SECRET`, `RECEIPT_SIGNING_PRIVATE_KEY` (Base64URL PKCS#8 Ed25519), `WEBHOOK_SECRET_ENCRYPTION_KEY`, `BYOS_CREDENTIAL_ENCRYPTION_KEY`, `POW_HMAC_SECRET`, `POW_DIFFICULTY_BITS`
- **Dev-Only Overrides (keep `false` in production):** `ENABLE_DEV_BILLING_SIMULATOR`, `ALLOW_DEV_LOOPBACK_WEBHOOKS`, `ALLOW_DEV_LOOPBACK_STORAGE`, `ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE`
- **Background Worker (`scripts/worker.mjs`):** `WORKER_POLL_INTERVAL_MS`, `WORKER_REAPER_INTERVAL_MS`, `WORKER_WEBHOOKS_INTERVAL_MS`

### 2. Start Local Backing Services

```bash
docker compose up -d
```

This starts:
- **PostgreSQL 18** on `127.0.0.1:5432`
- **MinIO S3** on `127.0.0.1:9000` (console on `127.0.0.1:9001`, bucket auto-initialized as private)
- **Mailpit** SMTP on `127.0.0.1:1025` and web inbox UI on `http://localhost:8025`

### 3. Install Dependencies, Migrate, and Run

```bash
npm install
npm run db:migrate
npm run db:migrate   # Verify migration idempotency
npm run dev
```

Optionally run the background job worker daemon (reaper sweeps, webhook dispatch, email/reminder jobs):

```bash
npm run worker
# Or process due jobs once and exit:
node scripts/worker.mjs --once
```

---

## Available Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| `npm run dev` | `next dev` | Start Next.js development server (React Strict Mode enabled) |
| `npm run build` | `next build` | Build production bundle (standalone output) |
| `npm run start` | `next start` | Start Next.js production server |
| `npm run lint` | `eslint` | Run ESLint across the repository (0 errors, 0 warnings required) |
| `npm run typecheck` | `tsc --noEmit` | Run strict TypeScript type-checking |
| `npm test` | `vitest run` | Run Vitest unit tests, wire golden vectors, and `security-audit.test.ts` |
| `npm run test:e2e` | `node scripts/e2e-verify.mjs` | Run 35-section Node `fetch` E2E verification against running local stack |
| `npm run test:browser` | `playwright test` | Run 15 Playwright real-browser specs against production build (`next start`) |
| `npm run test:browser:dev` | `node scripts/run-playwright-dev.mjs` | Run Playwright real-browser suite against `next dev` (React Strict Mode) |
| `npm run ext:check` | `node scripts/verify-extension.mjs` | Validate MV3 browser extension manifest, CSP, icons, and storage hygiene |
| `npm run env:check` | `node scripts/env-check.mjs` | Validate environment variables (pass `--strict` or `NODE_ENV=production` to enforce prod rules) |
| `npm run db:migrate` | `node scripts/migrate.mjs` | Apply idempotent SQL migrations (46 files) |
| `npm run db:backup` | `node scripts/db-backup.mjs` | Create encrypted `GWBK` PostgreSQL backup snapshot and upload to backup R2 bucket |
| `npm run db:restore` | `node scripts/db-restore.mjs` | Decrypt and optionally restore an encrypted `GWBK` PostgreSQL backup snapshot |
| `npm run db:verify` | `node scripts/verify-backup-restore.mjs` | Verify backup encryption/decryption round-trip integrity |
| `npm run worker` | `node scripts/worker.mjs` | Run `SKIP LOCKED` background worker daemon (reaper, webhooks, email, reminders) |
| `npm run cli` | `node bin/gateward.mjs` | Run the Gateward CLI (`gateward`) |

---

## Verification Gate

Before committing or reporting completion, run the full verification gate:

1. If database schema changed: `npm run db:migrate` **twice** (confirming idempotency)
2. `npm run typecheck` (0 errors)
3. `npm run lint` (0 errors, 0 warnings)
4. `npm test` (all Vitest unit tests + `security-audit.test.ts` passing)
5. `npm run build` (clean production build)
6. `npm run test:e2e` (35/35 Node E2E sections when changing routes, APIs, auth, crypto, or public pages)
7. `npm run test:browser` & `npm run test:browser:dev` (15 Playwright real-browser specs green in both production and React Strict Mode)

---

## Repository Layout

```text
gateward/
├── AGENTS.md                   # Repository agent rules, CSP guardrails, and verification workflow
├── docker-compose.yml          # Local PostgreSQL 18, MinIO, and Mailpit services
├── .env.example                # Environment variable reference
├── playwright.config.ts        # Playwright real-browser test configuration
├── bin/
│   └── gateward.mjs            # CLI entrypoint (`gateward`)
├── docs/                       # Product, crypto, threat model, architecture, DB/API, UI specs & dev log
├── e2e/                        # Playwright real-browser smoke specs & CSP/console guard fixtures
├── migrations/                 # Idempotent PostgreSQL migrations (46 files)
├── scripts/                    # migrate.mjs, worker.mjs, db-backup/restore, e2e-verify.mjs
└── src/
    ├── proxy.ts                # Per-request CSP nonce, security headers, and custom-domain tenant resolution
    ├── app/                    # Next.js 16 App Router (65 page routes + 197 API route handlers)
    ├── components/             # Crisp Light UI primitives, workspace consoles, and recipient portals
    ├── cli/                    # CLI implementation & tests
    └── lib/                    # Web Crypto engine, DB pool/schema, S3/BYOS storage, security, jobs, audit
```

---

## Documentation Index

- **Wire Protocol & Crypto Primitives (Source of Truth):** [`docs/PROTOCOL.md`](docs/PROTOCOL.md)
- **Product Requirements (v1.x):** [`docs/01-PRD.md`](docs/01-PRD.md)
- **Browser Cryptography Specification:** [`docs/02-CRYPTO-SPEC.md`](docs/02-CRYPTO-SPEC.md)
- **Security & Threat Model:** [`docs/03-THREAT-MODEL.md`](docs/03-THREAT-MODEL.md)
- **System Architecture & Worker Topology:** [`docs/04-ARCHITECTURE.md`](docs/04-ARCHITECTURE.md)
- **Database Schema & REST API Reference:** [`docs/05-DATABASE-API.md`](docs/05-DATABASE-API.md)
- **Sitemap, UI States & Crisp Light Design System:** [`docs/06-SITEMAP-UI.md`](docs/06-SITEMAP-UI.md)
- **Production Deployment & Operations Runbook:** [`docs/07-DEPLOYMENT-RUNBOOK.md`](docs/07-DEPLOYMENT-RUNBOOK.md)
- **Development Log & Backlog:** [`docs/DEVELOPMENT-LOG.md`](docs/DEVELOPMENT-LOG.md)
- **Agent & Contributor Guardrails:** [`AGENTS.md`](AGENTS.md)
