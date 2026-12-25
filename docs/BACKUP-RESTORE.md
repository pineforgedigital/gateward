# Gateward Encrypted Database Backup & Restore Runbook

Zero-cost nightly backups run via GitHub Actions (`.github/workflows/db-backup.yml`), dump PostgreSQL in compressed custom format, encrypt locally using authenticated AES-256-GCM (`GWBK` v1 envelope with `scrypt` key derivation), verify decryptability in-memory before upload, and store snapshots in an isolated private Cloudflare R2 bucket.

---

## 1. One-Time Setup (5 Minutes)

### Step A: Create a Dedicated Private R2 Backup Bucket
1. In Cloudflare R2, create a new bucket named **`gateward-db-backups`** (keep it completely separate from `gateward-transfers` and **do not** attach a public domain).
2. Optional safety net: add a Bucket Lifecycle Rule in Cloudflare R2 to expire objects under `backups/` after 30 days (the backup script itself already prunes snapshots older than 14 days while always preserving the latest snapshot).
3. Under **R2 -> Manage R2 API Tokens**, create a scoped **Object Read & Write** token restricted strictly to `gateward-db-backups`.

### Step B: Generate an Offline Backup Encryption Key
Generate a dedicated 32-byte key (different from your Railway keys):
```bash
openssl rand -hex 32
```
Save a copy of this key in your password manager alongside your exported Railway environment variables and Cloudflare DNS zone file.

### Step C: Add GitHub Repository Secrets
In GitHub -> **Settings -> Secrets and variables -> Actions -> New repository secret**, add these 6 secrets:

| Secret Name | Value |
| :--- | :--- |
| `BACKUP_DATABASE_URL` | Your Supabase Shared Pooler Session-Mode URI (`postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true`) |
| `DB_BACKUP_ENCRYPTION_KEY` | The 64-char hex key you generated in Step B |
| `BACKUP_S3_ENDPOINT` | `https://<cloudflare-account-id>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET` | `gateward-db-backups` |
| `BACKUP_S3_ACCESS_KEY_ID` | R2 Access Key ID for `gateward-db-backups` |
| `BACKUP_S3_SECRET_ACCESS_KEY` | R2 Secret Access Key for `gateward-db-backups` |

Optional backup script overrides:
- `BACKUP_S3_REGION` (defaults to `auto`)
- `BACKUP_S3_FORCE_PATH_STYLE` (defaults to `false` for R2; set `true` for MinIO)
- `BACKUP_RETENTION_DAYS` (defaults to `14`)

### Step D: Run Your First Test Backup
1. Open your GitHub repository -> **Actions -> Nightly Encrypted DB Backup -> Run workflow**.
2. Confirm the job succeeds and logs the uploaded `s3://gateward-db-backups/backups/...` object key and SHA-256 checksum.
3. GitHub will email you automatically if any future nightly run fails.

---

## 2. How to Decrypt & Restore a Backup

Set your backup R2 credentials and `DB_BACKUP_ENCRYPTION_KEY` in `.env.local` (or shell env), then inspect or restore:

### Download & Decrypt Latest Backup to a Local File (Safe — Does Not Touch Any DB)
```bash
npm run db:restore -- --latest --out ./gateward-latest.dump
```

### Restore Into a Fresh or Recovery Database
Requires local PostgreSQL 18 `pg_restore` installed on `PATH`. Always test into a staging/recovery database first if possible (`RESTORE_DATABASE_URL`; falls back to `DATABASE_URL` when unset), then run:
```bash
RESTORE_DATABASE_URL="postgresql://..." npm run db:restore -- --latest --apply --confirm-database-overwrite
```

On Windows PowerShell:
```powershell
$env:RESTORE_DATABASE_URL="postgresql://..."; npm run db:restore -- --latest --apply --confirm-database-overwrite
```

You can also target a specific snapshot key (`--key backups/YYYY-MM-DD/gateward-....dump.gwbk`) or a local encrypted file (`--file ./backup.dump.gwbk`).
