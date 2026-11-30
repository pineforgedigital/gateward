# Gateward — Database Schema & API Specification

- **Document:** `05-DATABASE-API.md`
- **Version:** 2.0
- **Database:** PostgreSQL 18 (`src/lib/db/schema.sql`, `migrations/0001`–`0023`)
- **Wire Protocol Source of Truth:** [`docs/PROTOCOL.md`](PROTOCOL.md)
- **Scope:** Migration history (`0001`–`0023`), catalog of all 43 relational tables, all 128 REST API endpoints, standard status/cache semantics, and all 35 rate-limit policies.

---

## 1. Zero-Knowledge & Idempotency Rules

1. **Zero-Knowledge Boundary:** PostgreSQL stores only opaque ciphertexts (`encrypted_metadata`, `wrapped_mtk`, `encrypted_sender_label`, `encrypted_matter_meta`, `encrypted_room_meta`, `encrypted_note`, `encrypted_signature`), public keys, Argon2id/SHA-256 verifiers, and HMAC-salted IP hashes (`IP_HASH_PEPPER`). Plaintext filenames, secrets, matter titles, visual signatures, and decryption keys are **never** stored.
2. **Schema Parity:** Every migration in `migrations/` (`0001`–`0023`) is idempotent and synced verbatim into `src/lib/db/schema.sql`. Run `npm run db:migrate` twice after any schema change to verify idempotency.

---

## 2. Migration History (`0001`–`0023`)

| Migration | Milestone / Capability Added |
| :--- | :--- |
| `0001_initial_schema.sql` | Baseline schema (`users`, `passkeys`, `dropboxes`, `transfers`, `contacts`, `audit_events`, `sessions`, `webauthn_challenges`, `recovery_challenges`, `rate_limits`, `transfer_otps`). |
| `0002_workspace_audit_chain.sql` | KEK-encrypted `encrypted_sender_label` and SHA-256 hash-chained `audit_events` (`seq`, `chain_user_id`, `prev_event_hash`, `event_hash`). |
| `0003_plans_entitlements.sql` | Plan tiers (`free`, `pro`, `team`), `plan_updated_at`, and Stripe billing IDs on `users`. |
| `0004_organizations_team_dropboxes.sql` | `organizations`, `organization_members` (RBAC), team `dropboxes`, and `transfer_key_envelopes`. |
| `0005_passkey_prf_vault.sql` | `passkeys.prf_salt`, `prf_wrapped_vault_key`, `prf_enrolled_at` for biometric vault unlock. |
| `0006_resumable_chunks.sql` | `transfer_chunks` manifest and `transfers.burn_grace_until` lease protection. |
| `0007_developer_platform.sql` | `api_keys` (`gw_live_`), `webhooks` (AES-GCM encrypted secrets), and `webhook_deliveries` outbox. |
| `0008_enterprise_governance.sql` | `org_policies`, `governance_audit_events` SHA-256 chain, and session metadata (`user_agent_family`, `ip_hash_prefix`). |
| `0009_advanced_workflows.sql` | `max_downloads` (`1..25`), `available_at` embargoes, `dropboxes.intake_schema_json`, and `transfer_acknowledgements`. |
| `0010_deep_crypto_byos.sql` | `quorum_ceremonies`, `quorum_ceremony_approvals`, `user_keys` versioning, `org_storage_configs` (BYOS), and `transfers.storage_org_id`. |
| `0011_production_infra.sql` | `background_jobs` (`SKIP LOCKED`), `billing_webhook_events` idempotency, and `org_custom_domains`. |
| `0012_pow_anti_abuse.sql` | `pow_consumed_nonces` single-use replay guard for Web Crypto Proof-of-Work. |
| `0013_exchange_rooms.sql` | `exchange_rooms`, `room_key_envelopes`, and `room_items` for `/r/[id]#<roomKey>`. |
| `0014_account_ergonomics.sql` | `password_reset_tokens`, `email_change_tokens`, auto-lock & notification preferences, and `emergency_kit_saved_at`. |
| `0015_matters_and_templates.sql` | `matters`, `matter_key_envelopes`, `request_templates`, and `room_item_chunks`. |
| `0016_portal_attestation_reminders.sql` | Branded firm portals (`portal_*`, `listed_on_portal`), `transfer_attestations`, and transfer/dropbox expiry reminders. |
| `0017_bulk_dispatch.sql` | `dispatch_batches` and `batch_id` links on `transfers` and `dropboxes`. |
| `0018_smart_client_intake.sql` | `dropbox_checklist_slots` and `transfers.checklist_slot_id` for named document slots & staff review. |
| `0019_privacy_tools.sql` | `watermark_preview` flags on `transfers`, `request_templates`, and `enforce_watermark_preview` on `org_policies`. |
| `0020_compliance_and_multi_attestation.sql` | Sequential multi-party attestations (`1..5` steps, `previous_attestation_hash`) and `compliance.pack_exported` governance event. |
| `0021_smart_intake_auto_chase.sql` | Per-slot `instructions`, `accepted_extensions`, `strict_extensions`, local `rename_pattern`, `dropbox_reminder_schedules`, `dropboxes` chase lifecycle controls (`chase_enabled`, `chase_paused_at`, `chase_cancelled_at`, `(48, 24, 6, 4)` offset check), and `dropbox.chase_updated` governance event. |
| `0022_hardened_viewing_and_signature_stamps.sql` | Added `transfers.require_fence_view` (`BOOLEAN DEFAULT FALSE`) and optional visual signature stamp commitment + sender-encrypted PNG envelope columns on `transfer_attestations` (`signature_sha256_hex`, `signature_mode`, `signature_ephemeral_public_key`, `encrypted_signature`). |
| `0023_notifications_abuse_operator.sql` | Added `users.email_verified_at` + granular notification flags (`notify_on_transfer_burned`, `notify_on_attestation_completed`, `notify_on_expiry_summary`), foreign-key-free `abuse_reports` table for Strict Zero-Oracle public safety reporting, and `operator.report_triaged` / `operator.resource_takedown` governance audit event types. |

---

## 3. PostgreSQL Table Catalog (43 Tables in `src/lib/db/schema.sql`)

| Domain | Tables | Key Notes |
| :--- | :--- | :--- |
| **Identity, Auth & Keys** | `users`, `user_keys`, `passkeys`, `sessions`, `webauthn_challenges`, `recovery_challenges`, `password_reset_tokens`, `email_change_tokens` | Argon2id password/PIN verifiers, X25519 public keys, wrapped private keys, monotonic `user_keys` (`active` / `decrypt_only` / `retired`), opaque SHA-256 session tokens, 30-min single-use lifecycle tokens. |
| **Organizations & Multi-Tenancy** | `organizations`, `organization_members`, `org_policies`, `org_storage_configs`, `org_custom_domains` | RBAC (`owner`/`admin`/`member`), portal branding (`/p/[slug]`), security policy ceilings, AES-GCM envelope-encrypted BYOS credentials, DNS TXT verified hostnames. |
| **Transfers & Dropboxes** | `dropboxes`, `dropbox_checklist_slots`, `dropbox_reminder_schedules`, `transfers`, `transfer_chunks`, `transfer_key_envelopes`, `quorum_ceremonies`, `quorum_ceremony_approvals`, `transfer_otps`, `transfer_acknowledgements`, `transfer_attestations`, `contacts` | 5 MiB chunk manifests, `KeyB` transient `server_key_share`, team/Shamir `share_index` envelopes, OTP hashes, one-shot X25519 acks, chained Ed25519 attestations (`1..5`) with optional sender-encrypted visual signature stamps (`gateward-v1-attestation-sig`), `require_fence_view` preview flag, checklist slot instructions/format hints/review state, and multi-checkpoint Auto-Chase reminder schedules (`pending`/`sent`/`cancelled`/`suppressed`). |
| **Exchange Rooms** | `exchange_rooms`, `room_key_envelopes`, `room_items`, `room_item_chunks` | Bi-directional `/r/[id]` rooms (`active`/`burned`/`expired`), Argon2id `access_verifier_hash`, 5-strike PIN lockout, host/team X25519 envelopes, per-item chunk manifests. |
| **Matters, Templates & Bulk** | `matters`, `matter_key_envelopes`, `request_templates`, `dispatch_batches` | Encrypted client matter folders with cascade burn, reusable policy-clamped send/dropbox/room templates, and CSV bulk dispatch containers (`1..50` recipients). |
| **Audit, Developer, Billing & Ops** | `audit_events`, `governance_audit_events`, `api_keys`, `webhooks`, `webhook_deliveries`, `background_jobs`, `billing_webhook_events`, `rate_limits`, `pow_consumed_nonces`, `abuse_reports` | Dual SHA-256 hash chains, `gw_live_` SHA-256 key hashes, SSRF-guarded webhook outbox, `FOR UPDATE SKIP LOCKED` job queue, Stripe event idempotency, sliding-window rate limits, single-use PoW nonces, and FK-free metadata-only safety reports. |

---

## 4. REST API Surface (128 Route Handlers under `src/app/api/`)

Every `route.ts` handler exports `export const dynamic = "force-dynamic"` and returns `Cache-Control: no-store` responses via `jsonNoStore` / `unavailableResponse` / `rateLimitExceededResponse` (enforced statically by `security-audit.test.ts`).

### 4.1 Account, Auth, Passkeys & Recovery (32 routes)
- **Account (4):** `POST /api/account/delete`, `POST /api/account/email-change/request`, `POST /api/account/email-change/confirm`, `GET|PATCH /api/account/preferences`
- **Signup / Login / Session (8):** `POST /api/auth/signup`, `POST /api/auth/login/salt`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/[id]`, `POST /api/auth/sessions/revoke-others`
- **Keys & Password (6):** `GET /api/auth/keys`, `POST /api/auth/keys/rotate`, `GET /api/auth/password/labels`, `POST /api/auth/password/change`, `POST /api/auth/password/passkey-reset/init`, `POST /api/auth/password/passkey-reset/complete`
- **Recovery & Reset (7):** `POST /api/auth/recovery/init`, `POST /api/auth/recovery/complete`, `POST /api/auth/recovery-key/init`, `POST /api/auth/recovery-key/rotate`, `POST /api/auth/password-reset/request`, `POST /api/auth/password-reset/validate`, `POST /api/auth/password-reset/complete`
- **WebAuthn Passkeys & PRF (7):** `GET|DELETE /api/auth/passkeys`, `POST /api/auth/passkeys/register/options`, `POST /api/auth/passkeys/register/verify`, `POST /api/auth/passkeys/login/options`, `POST /api/auth/passkeys/login/verify`, `GET /api/auth/passkeys/prf/credentials`, `POST /api/auth/passkeys/prf/enroll`

### 4.2 Transfers, Dropboxes, Contacts & Rooms (43 routes)
- **Transfers (21):** `GET /api/transfers`, `POST /api/transfers/init`, `POST /api/transfers/[id]/complete`, `POST /api/transfers/[id]/resume`, `GET /api/transfers/[id]/info`, `POST /api/transfers/[id]/reveal`, `POST /api/transfers/[id]/confirm-burn`, `POST /api/transfers/[id]/burn`, `POST /api/transfers/[id]/send-email`, `POST /api/transfers/[id]/otp/request`, `PATCH /api/transfers/[id]/label`, `POST /api/transfers/[id]/ack`, `GET|POST /api/transfers/[id]/attest`, `GET /api/transfers/[id]/attestation`, `GET /api/transfers/[id]/receipt`, `POST /api/transfers/[id]/decrypt-inbound`, `GET|POST /api/transfers/[id]/quorum/ceremonies`, `POST /api/transfers/[id]/quorum/ceremonies/[ceremonyId]/approve`, `POST /api/transfers/[id]/quorum/ceremonies/[ceremonyId]/finalize`, `POST /api/transfers/contact-drop/init`, `POST /api/transfers/contact-drop/[id]/complete`
- **Dropboxes (8):** `GET|POST /api/dropboxes`, `GET /api/dropboxes/[id]/public`, `POST /api/dropboxes/[id]/init`, `POST /api/dropboxes/[id]/complete`, `POST /api/dropboxes/[id]/close`, `PATCH /api/dropboxes/[id]/portal-listing`, `POST /api/dropboxes/[id]/slots/[slotId]/review`, `PATCH /api/dropboxes/[id]/chase`
- **Exchange Rooms (9):** `GET|POST /api/rooms`, `GET /api/rooms/[id]/info`, `POST /api/rooms/[id]/access`, `POST /api/rooms/[id]/burn`, `GET /api/rooms/[id]/receipt`, `POST /api/rooms/[id]/items/note`, `POST /api/rooms/[id]/items/init`, `POST /api/rooms/[id]/items/[itemId]/complete`, `GET /api/rooms/[id]/items/[itemId]/download`
- **Contacts (5):** `GET /api/contacts`, `POST /api/contacts/request`, `POST /api/contacts/[id]/accept`, `POST /api/contacts/[id]/verify`, `POST /api/contacts/[id]/revoke`

### 4.3 Matters, Templates, Batches & Organizations (23 routes)
- **Matters (3):** `GET|POST /api/matters`, `GET|PATCH /api/matters/[id]`, `POST /api/matters/[id]/close-burn`
- **Templates (2):** `GET|POST /api/templates`, `PATCH|DELETE /api/templates/[id]`
- **Bulk Dispatch Batches (4):** `GET|POST /api/batches`, `GET /api/batches/[id]`, `POST /api/batches/[id]/invite`, `POST /api/batches/[id]/revoke`
- **Organizations & Enterprise (14):** `GET|POST /api/orgs`, `PATCH /api/orgs/[id]/branding`, `GET|PATCH /api/orgs/[id]/policies`, `GET|PATCH /api/orgs/[id]/portal`, `GET|POST /api/orgs/[id]/members`, `PATCH|DELETE /api/orgs/[id]/members/[memberId]`, `POST /api/orgs/[id]/members/[memberId]/accept`, `POST /api/orgs/[id]/members/[memberId]/decline`, `POST /api/orgs/[id]/transfer-ownership`, `GET|PUT|DELETE /api/orgs/[id]/storage`, `POST /api/orgs/[id]/storage/test`, `GET|POST /api/orgs/[id]/domains`, `DELETE /api/orgs/[id]/domains/[domainId]`, `POST /api/orgs/[id]/domains/[domainId]/verify`

### 4.4 Audit, Developer, Billing, Settings, Security, Abuse & Internal Ops (30 routes)
- **Audit & Compliance (3):** `GET /api/audit`, `GET /api/audit/governance`, `GET /api/audit/compliance-pack`
- **Developer Platform (6):** `GET|POST /api/developer/keys`, `DELETE /api/developer/keys/[id]`, `GET|POST /api/developer/webhooks`, `DELETE /api/developer/webhooks/[id]`, `GET /api/developer/webhooks/[id]/deliveries`, `POST /api/developer/webhooks/[id]/test`
- **Billing (5):** `GET /api/billing/status`, `POST /api/billing/checkout`, `POST /api/billing/portal`, `POST /api/billing/dev-switch`, `POST /api/billing/webhooks/stripe`
- **Settings (1):** `PATCH /api/settings/branding`
- **Public Security / Health / Keys / Abuse (4):** `GET /api/security/pow-challenge`, `GET /api/health`, `GET /api/well-known/receipt-keys`, `POST /api/abuse/report`
- **Internal Ops (`CRON_SECRET`-gated) (6):** `POST /api/internal/reaper`, `POST /api/internal/webhooks/dispatch`, `POST /api/internal/jobs/run`, `GET /api/internal/jobs/dead-letter`, `POST /api/internal/jobs/[id]/retry`, `GET /api/internal/metrics`
- **Internal Metadata-Only Operator Console (`OPERATOR_EMAILS` + verified `gw_session`, `404` otherwise) (5):** `GET /api/operator/overview`, `GET /api/operator/reports`, `PATCH /api/operator/reports/[id]`, `GET /api/operator/lookup`, `POST /api/operator/takedown`

### 4.5 Standard Status Semantics
- `401 Unauthorized`: Invalid PIN/OTP (includes `attempts_remaining`), missing/invalid session, or invalid room access.
- `403 Forbidden`: RBAC failure, PoW failure/replay (`POW_REPLAYED`), or plan entitlement gate (`PLAN_UPGRADE_REQUIRED`).
- `404 / 410`: Uniformly returns `Transfer/Dropbox/Room unavailable` on missing, expired, burned, or cross-tenant domain mismatches.
- `409 Conflict`: Concurrent state mismatch (e.g., `KEY_SYNC_CONFLICT`, `BYOS_ACTIVE_TRANSFERS_EXIST`).
- `425 Too Early`: Embargoed transfer before `available_at` (`TRANSFER_NOT_YET_AVAILABLE`).
- `429 Too Many Requests`: Sliding-window rate limit exceeded (returns `Retry-After` header).

---

## 5. PostgreSQL Sliding-Window Rate Limits (`src/lib/security/rate-limit.ts`)

All 35 rate-limit policies serialize per `bucketKey` via `pg_advisory_xact_lock` inside a transaction and store only hashed IP/user buckets (`rate_limits` rows are swept by `reaper.sweep`):

| Policy Key | Max Requests | Window | Policy Key | Max Requests | Window |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `reveal` | `10` | `60s` | `roomInfo` | `120` | `60s` |
| `transferInit` | `30` | `3600s` | `roomAccess` | `20` | `300s` |
| `transferResume` | `60` | `3600s` | `roomWrite` | `60` | `300s` |
| `dropboxInit` | `10` | `3600s` | `passwordResetRequestIp` | `5` | `900s` |
| `auth` | `10` | `900s` | `passwordResetRequestEmail` | `3` | `900s` |
| `sendEmail` | `10` | `3600s` | `passwordResetComplete` | `10` | `900s` |
| `otpRequestIp` | `5` | `300s` | `emailChangeRequest` | `5` | `3600s` |
| `otpRequestTransfer` | `5` | `900s` | `accountDelete` | `5` | `3600s` |
| `labelUpdate` | `60` | `300s` | `batchCreate` | `10` | `3600s` |
| `orgMemberInvite` | `20` | `3600s` | `batchTransferInit` | `150` | `3600s` |
| `passkeyPrfEnroll` | `20` | `3600s` | `batchSendEmail` | `150` | `3600s` |
| `apiKeyRequest` | `120` | `60s` | `batchDropboxInvite` | `150` | `3600s` |
| `developerManage` | `30` | `300s` | `compliancePackExport` | `10` | `300s` |
| `transferInfo` | `60` | `60s` | `dropboxPublic` | `120` | `60s` |
| `transferAck` | `10` | `300s` | `dropboxSlotReview` | `120` | `300s` |
| `powChallengeIp` | `120` | `60s` | `dropboxChaseManage` | `30` | `300s` |
| `webhookTest` | `10` | `300s` | `abuseReport` | `5` | `3600s` |
| `operatorAction` | `60` | `300s` | | | |
