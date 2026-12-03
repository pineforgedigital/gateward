# Gateward System Health, Adversarial Security, Chaos Engineering, Database Performance & Load/Stress Audit Report

**Audit Date:** 2026-12-02  
**Environment:** Local Production Runtime (`NODE_ENV=production`, `next start -H 127.0.0.1 -p 3005`, `scripts/worker.mjs`) backed exclusively by local Docker PostgreSQL 18 (`127.0.0.1:5432`), local MinIO (`127.0.0.1:9000`), and local Mailpit (`127.0.0.1:1025`). Zero application source files, migrations, or configs were modified.

---

## 1. Executive Summary & Launch Verdict

### Overall Launch Verdict: **NOT READY — BLOCKERS FOUND**

Gateward's core zero-knowledge cryptography (AES-256-GCM chunks, X25519 key wrapping, split-key PBKDF2/Argon2id verifiers, nonce CSP, `#fragment` isolation), transactional Burn-After-View (`1/20`), Stripe webhook deduplication (`1/5`), Operator Console entry gate / maintenance immunity / private sandbox isolation, and baseline automated suites (**91/91 Vitest files**, **33/33 API E2E scenarios**, **15/15 Playwright browser tests**) performed solidly under both normal and spike load (**555.9 RPS** peak at 100 concurrent workers with **0 unexpected errors**).

However, **9 High** and **11 Medium** findings were confirmed across static review, live adversarial exploitation, fuzzing, and database scaling analysis that block an immediate public production launch—most urgently 3 live-exploitable revoked-org-member IDORs, operator passkey bypass via email password reset, unpinned BYOS virtual-host / runtime SSRF gaps, unsigned `ContentLength` on presigned PUT URLs ("Denial of Wallet"), `split_key_email` transient server key visibility + Postgres co-location on SMTP retry, `org`-scoped SHA-256 governance audit chain breakage upon user deletion (`valid: false` observed live), an unhandled HTTP `500` crash on negative `total_size_bytes` via Zod v4 `.superRefine`, and unbounded growth of 7 utility/queue tables (`~7,200` idle `background_jobs` rows/day).

### Finding Totals
| Severity | Count | Summary Focus |
|---|---:|---|
| **CRITICAL** | **0** | No plaintext payload/file key bypass in default magic-link, dropbox, or room flows; Burn-After-View `FOR UPDATE` race held `1/20`. |
| **HIGH** | **9** | 3 revoked-member IDORs (Rooms, Batches, Webhooks), Operator email-reset passkey bypass, BYOS virtual-host/runtime SSRF, unsigned presigned PUT `ContentLength`, `split_key_email` server exposure + DB retry co-location, `org` audit-chain breakage on user deletion, unpruned `background_jobs` + missing `transfers(dropbox_id)` index. |
| **MEDIUM** | **11** | Webhook/BYOS DNS-rebinding TOCTOU, unrevoked `gw_live_*` API keys on password reset/change, leftmost `X-Forwarded-For` trust + login per-email limit missing, org API keys listing personal outbound transfers, missing CSRF `Origin` checks, HTTP 500 Zod `.superRefine` fuzz crash, Free TTL bypass via `burn_after_view` + room pending-quota race, loopback boot-check bypass, dropbox `/init` quota amplification, 6 other unpruned tables + `audit-tools` OOM risk, missing worker lease fencing token + 8.3m webhook batch timeout. |
| **LOW** | **8** | Node/Docker image patch levels (`node:22.18-alpine` / `v26.13.0`), `/security` & `/legal/privacy` claim discrepancies, `/recovery` `"Email reset"` tab wrapping, unguarded dev fallbacks + billing adapter label leak, revoked former owner `recipient_id` residual read, minor `ssrf.ts`/`pow.ts` edge cases, `sanitizeOperatorNextPath` prefix + login timing + widened `connect-src`, Argon2id held inside `/reveal` DB row lock. |
| **PASS** | **31** | All baseline checks, operator RBAC/unlock/sandbox/maintenance immunity, XSS/URI sanitization, PIN 5-strike auto-burn, PoW replay protection, login/signup/abuse `429` limits, suspension invalidation, Burn/Max1/DropboxComplete/Stripe races, orphan S3 purge, stale worker lock recovery, webhook 302 rejection & dead-letter PII scrubbing, core PK query plans, and full automated test suites. |

---

## 2. Master Scorecard Table

| Area | Check | Status | Evidence | File / Line Reference |
|---|---|---|---|---|
| **Sec 1** | DB migrations idempotent (2x) + `typecheck` + `lint` + `test` + `build` | **PASS** | 2x `db:migrate` clean; `tsc --noEmit` 0 errs; `eslint` 0 errs/warns; Vitest `91/91` (`368/368`); `next build` clean. | `migrations/0028_*`, `package.json:10-21` |
| **Sec 1** | Runtime & supply chain (`node -v`, `Dockerfile`, `npm audit --omit=dev`) | **WARN (LOW)** | Prod `npm audit --omit=dev`: **0 vulns** (`cross-spawn` critical in devDeps only). Host Node `v26.13.0` (vs `26.13.1`), `Dockerfile` unpinned mutable `node:22.18-alpine` (vs `22.23.5`). | `Dockerfile:4-21`, `package.json:25-51` |
| **Sec 1** | `next.config.ts` image/header posture | **PASS** | `poweredByHeader: false`, `reactStrictMode: true`, default `dangerouslyAllowSVG: false`, strict CSP headers in `src/proxy.ts`. | `next.config.ts:1-18`, `src/proxy.ts:52-59` |
| **Sec 1** | Billing dev simulator, `CRON_SECRET`, `NEXT_PUBLIC_*`, logger hygiene | **PASS** (minor **LOW**) | Dev billing blocked when `NODE_ENV=production` (only `local_dev_simulator` label leaks when Stripe unset); `CRON_SECRET` fails closed (`timingSafeEqual`); only `NEXT_PUBLIC_APP_URL` used server-side; zero `console.*` in non-test `src/`. | `src/lib/billing/provider.ts:44-51,154-159`, `src/lib/security/cron-auth.ts:13-34`, `scripts/worker.mjs` |
| **Sec 1** | Startup boot check & local fallback isolation | **FAIL (MED)** | `shouldEnforceProductionBootCheck` skips ALL checks if `NEXT_PUBLIC_APP_URL` is loopback; 6 dev fallbacks (`localhost:3000`, `127.0.0.1:1025`, PoW secret) lack `NODE_ENV` guards. | `src/lib/config/env-check.ts:654-670`, `src/lib/security/pow.ts:72-81`, `src/lib/email/mailer.ts:51-57` |
| **Sec 1** | `/security` & `/legal/privacy` claims vs Postgres metadata | **WARN (LOW)** | `/security` claims intake prompts encrypted (plaintext `intake_schema_json` + `dropbox_checklist_slots`) and `7-day` max TTL (Pro/Team allow 30d); `/legal/privacy` omits `dropboxes.title`, `reminder_email`, operator search visibility. | `src/app/(public)/security/page.tsx:22,89`, `src/app/(public)/legal/privacy/page.tsx:55-80`, `src/lib/db/schema.sql:103-116` |
| **Sec 1** | `/recovery` tab layout | **WARN (LOW)** | `maxWidth="md"` (`446px` inner card) + two `"Zero data loss"` badges + `gap-6` forces `"Email reset"` tab to wrap to row 2 on desktop. | `src/app/(auth)/recovery/page.tsx:9`, `src/components/auth/RecoveryForm.tsx:281-425`, `src/components/ui/Tabs.tsx:83` |
| **Sec 2** | Production runtime boot (`next start` + `worker.mjs`) | **PASS** | `/api/health` returned `200 ok`; web `141.43 MB` RSS (`65.91 MB` heapUsed), worker `100.54 MB` RSS (`25.89 MB` heapUsed), PG `3` conns (`1` active, `2` idle). | `src/app/api/health/route.ts`, `scripts/worker.mjs` |
| **Sec 3.1** | Cross-tenant transfer/dropbox/matter/org/batch attachment | **PASS** | User B got `404` burning/reading User A transfers, closing Org A dropbox, patching Org A branding; `403` attaching Org A matter or using revoked org API key. | `src/lib/matters/server.ts:36-111`, `src/lib/auth/context.ts:107-115` |
| **Sec 3.1** | Revoked org member access to Exchange Rooms | **VULNERABLE (HIGH)** | Revoked User B listed Org Room B (`true`), fetched its receipt (`200`), and **burned Org Room B (`200`)** live. | `src/lib/rooms/auth.ts:102-123`, `src/app/api/rooms/route.ts:105-117`, `burn/route.ts:41` |
| **Sec 3.1** | Revoked org member access to Batches | **VULNERABLE (HIGH)** | Revoked User B **revoked Org Batch B (`200`)** live; `invite` route similarly lacks active membership check. | `src/app/api/batches/[id]/revoke/route.ts:75-79`, `invite/route.ts:115-118` |
| **Sec 3.1** | Revoked/demoted org admin access to Org Webhooks | **VULNERABLE (HIGH)** | Revoked User B listed Org Webhook B (`true`) and **deleted it (`200`)** live. | `src/app/api/developer/webhooks/route.ts:63`, `[id]/route.ts:33`, `[id]/deliveries/route.ts:41`, `[id]/test/route.ts:47` |
| **Sec 3.1** | Org-scoped `gw_live_*` API key personal transfer leak & revoked owner `recipient_id` | **VULNERABLE (MED/LOW)** | Org A API key listed User A's personal outbound transfer (`orgKeyA_lists_personal_outbound: true`); revoked former owner keeps label/attestation read via `recipient_id`. | `src/lib/auth/context.ts:238-255`, `src/app/api/transfers/route.ts:113-124` |
| **Sec 3.2** | `/operator/*`, `/operator/unlock`, `/operator/sandbox` isolation, forged cookie, self-actions | **PASS** | Unauth/normal/unverified/Bearer all received uniform `404`; locked verified operator got `403 OPERATOR_UNLOCK_REQUIRED`; forged `gw_operator_sandbox=1` returned `is_sandbox: false`; open-redirect `next=//evil.com` neutralized; self-suspend & self-delete returned `400`. | `src/lib/operator/auth.ts:62-145`, `src/lib/operator/service.ts:1642-1772` |
| **Sec 3.2** | Operator takeover & passkey bypass via email password reset | **VULNERABLE (HIGH)** | `POST /api/auth/password-reset/request` accepted `200` for verified operator; `complete` resets password & auto-verifies email while `verifyOperatorCredential` still allows password mode when passkeys exist. | `src/app/api/auth/password-reset/complete/route.ts:134-147`, `src/lib/operator/step-up.ts:193-216` |
| **Sec 3.3** | Direct SSRF IP/domain blocking + 302 redirect rejection | **PASS** | All `http://` & `https://` `127.0.0.1`, `[::1]`, `localhost`, `169.254.169.254`, `10.0.0.1`, `.railway.internal` rejected `400` on webhooks & BYOS; live webhook `302` rejected (`HTTP 302 redirect rejected by webhook SSRF policy.`). | `src/lib/security/ssrf.ts:144-315`, `src/lib/jobs/handlers.ts:512-522` |
| **Sec 3.3** | BYOS virtual-host subdomain SSRF + missing runtime SSRF re-check + DNS rebinding TOCTOU | **VULNERABLE (HIGH/MED)** | `force_path_style = false` never validates `${bucket}.${endpoint}`; `resolveStorageBackend` skips SSRF check on saved endpoints; `assertSafeTargetUrl` doesn't pin resolved IP. | `src/lib/storage/s3.ts:86-99,160-250`, `src/lib/security/ssrf.ts:347-400` |
| **Sec 3.4** | Presigned PUT `ContentLength` enforcement (Denial of Wallet), Free TTL & Room quota bypass | **VULNERABLE (HIGH/MED)** | Declared `1024` B, directly uploaded **`2,097,152` B (`200 OK`)** to MinIO; `/complete` returned `400`, leaving 2 MB orphan in S3. Free user `burn_after_view: true` bypassed 7d cap with `ttl_seconds: 2592000` (`201`). | `src/lib/storage/s3.ts:322-329,505-514`, `src/lib/entitlements/enforce.ts:85`, `src/app/api/rooms/[id]/items/init/route.ts:149-157` |
| **Sec 3.5** | Split-key email zero-knowledge & BYOS AES-256-GCM encryption | **VULNERABLE (HIGH)** (BYOS/PW **PASS**) | Password/BYOS flows are client-KDF / AES-256-GCM AAD-bound; however `split_key_email` server holds `server_key_share` (`Key_B`), receives plaintext `key_a` on `/send-email` (`200`), and persists email body into `background_jobs.payload_json` on SMTP retry. | `src/app/api/transfers/[id]/send-email/route.ts:96,189-203`, `src/lib/email/delivery.ts:35-44`, `src/lib/storage/byos-crypto.ts:31-178` |
| **Sec 3.6** | Stored XSS, security headers & CSP | **PASS** | `javascript:`, `image/svg+xml`, malicious hex rejected `400`; portal `<script>` escaped cleanly as React text nodes; CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, `no-store` all active. | `src/lib/settings/branding.ts:12-195`, `src/lib/security/csp.ts:128-143` |
| **Sec 3.6** | Cookie-authenticated CSRF `Origin` validation | **VULNERABLE (MED)** | Sending `Origin: https://evil.example` on cookie-auth `POST /api/transfers/[id]/burn` succeeded with **`200 OK`** (server relies solely on `SameSite=Lax`). | `src/proxy.ts`, `src/lib/auth/session.ts:128` |
| **Sec 3.7** | PIN brute-force, PoW replay, rate limiting & suspension invalidation | **PASS** | PIN burned on 5th bad attempt (`[401,401,401,401,410,410]`); PoW replay returned `403 POW_REPLAYED`; login (`10x401->429`), abuse (`5x202->429`), signup (`10x201->429`); suspended user blocked on cookie & API key (`401`). | `src/app/api/transfers/[id]/reveal/route.ts:280-347`, `src/lib/security/pow.ts:294-306`, `src/lib/auth/context.ts:100` |
| **Sec 3.7** | Password change/reset revoking `api_keys` + `X-Forwarded-For` leftmost-hop trust | **VULNERABLE (MED)** | `gw_live_*` API key remained **`200 OK`** after password change; `extractClientIp` reads leftmost XFF hop; `/api/auth/login` lacks per-email rate limit. | `src/app/api/auth/password/change/route.ts:403-409`, `src/lib/security/ip-hash.ts:24-39`, `src/app/api/auth/login/route.ts:21-68` |
| **Sec 3.8** | Malformed input & fuzzing (`500` check) | **FAIL (MED)** | 6 of 7 fuzz inputs returned `400`/`410`/`200` cleanly, **but** `POST /api/transfers/init` with negative `total_size_bytes: -10` crashed Zod `.superRefine` (`calculateChunkCount`) returning **HTTP `500`**. | `src/lib/transfers/validation.ts:106-107`, `src/app/api/transfers/init/route.ts:83` |
| **Sec 4** | Race #1: 20x concurrent Burn-After-View & `max_downloads=1` reveals | **PASS** | **Strictly `1` succeeded (`200`), `19` rejected (`410`)** on both `burn_after_view` and `max_downloads=1`. | `src/app/api/transfers/[id]/reveal/route.ts:137-383` |
| **Sec 4** | Race #2: 15x concurrent `max_submissions=1` dropbox uploads | **WARN (MED)** | All `15/15` `/init` succeeded (`201`), while atomic `/complete` allowed **`1` (`200`) and rejected `14` (`410`)**; `db.submission_count = 1` (14 S3 blobs wait 24h for reaper). | `src/app/api/dropboxes/[id]/init/route.ts:102-197`, `complete/route.ts:186-192` |
| **Sec 4** | Race #3: 25x concurrent SHA-256 governance audit writes (clean chain) | **PASS** | `25/25` HTTP `201` writes serialized via advisory lock; verifier returned `valid: true`, `27/27` events intact, `0` forks. | `src/lib/db/governance-audit.ts:44-56` |
| **Sec 4** | Race #4: 5x parallel + 1x sequential duplicate Stripe webhooks | **PASS** | All `5` returned `200`: `1` processed (`duplicate: false`), `4` deduplicated (`duplicate: true`); sequential replay `duplicate: true`. | `src/app/api/billing/webhooks/stripe/route.ts:218-229` |
| **Sec 4** | Chaos #1–#4 (Abandon purge, stale lock, mock outage/302/PII scrub, 5s maintenance countdown) | **PASS** (static worker caveats **MED**) | Abandoned transfer/room item S3+DB purged; stale 10m running job recovered (`completed`); `email.send` & `reminder.send` PII scrubbed on dead-letter; `/redirect` 302 blocked & `/500` recovered via `/200` retry; 5s maintenance countdown transitioned to `503`, deleted non-op sessions (`0` left), kept operator signed in (`200`). | `src/lib/jobs/handlers.ts:119-359,512-522`, `src/lib/jobs/worker.ts:34-146`, `src/proxy.ts` |
| **Sec 5** | 3-stage load & stress (Stages A: 5w/20s, B: 30w/45s, C: 100w/30s) | **PASS** | Stage A: `357.35 RPS`, Stage B: `319.37 RPS`, Stage C: `555.9 RPS`, `0` `5xx`/unexpected errors; max 12 PG conns (`6` active peak); web `609 MB` RSS post-load, worker `89-104 MB` RSS. | Section 5 Telemetry below |
| **Sec 6** | Hot query plans (`EXPLAIN ANALYZE`) + governance audit chain integrity | **FAIL (HIGH)** | Core PK lookups `< 0.1 ms`; however `transfers(dropbox_id)` index missing (`Seq Scan` SubPlan on `/api/operator/resources?kind=dropbox`, 875 buffer hits) & deleted org members broke 3 `org` governance audit chains (`valid: false`). | `src/lib/operator/phase2-service.ts:168,193-198`, `src/lib/operator/audit-tools.ts:64-72` |
| **Sec 6** | Long-term DB bloat (11 ephemeral/utility tables) | **FAIL (HIGH)** | Only **4 of 11** pruned (`rate_limits`, `pow_consumed_nonces`, `password_reset_tokens`, `email_change_tokens`). **7 NOT pruned** (`background_jobs` adds ~7,200 rows/day idle, `sessions`, `webauthn_challenges`, `recovery_challenges`, `operator_sandbox_sessions`, `webhook_deliveries`, `billing_webhook_events`). | `src/lib/jobs/handlers.ts:232-254`, `scripts/worker.mjs:92-125` |
| **Sec 7** | Full API E2E (`npm run test:e2e`) & Full Playwright (`npx playwright test`) | **PASS** | Cleaned synthetic data, re-ran `db:migrate` x2 cleanly; `test:e2e`: **`33/33` passed**; Playwright: **`15/15` passed (41.4s)** with zero console/CSP errors. `git status` shows zero modified tracked files. | `scripts/e2e-verify.mjs`, `e2e/01..12*.spec.ts` |

---

## 3. Prioritized Findings & Fix Playbook

### HIGH Findings (9)

#### [H-1] Revoked Organization Member Retains Control Over Org Exchange Rooms
- **Location:** `src/lib/rooms/auth.ts:102-123` (`isRoomOrgAdminOrCreator`), `src/app/api/rooms/route.ts:105-117`, `src/app/api/rooms/[id]/burn/route.ts:41`, `src/app/api/rooms/[id]/receipt/route.ts:42`
- **Reproduction & Observed Output:**
  1. User B joined Org A as active admin and created Org Room B (`POST /api/rooms`).
  2. User A revoked User B (`organization_members.status = 'revoked'`).
  3. Revoked User B called `GET /api/rooms` (`revokedB_list_org_rooms_contains_roomB: true`), `GET /api/rooms/${roomBId}/receipt` (**`200 OK`**), and `POST /api/rooms/${roomBId}/burn` (**`200 OK`**, destroying Org A's active room).
- **Root Cause:** `isRoomOrgAdminOrCreator` short-circuits `if (room.creator_user_id === userId) return true;` without verifying `room.organization_id === null` or active membership. `GET /api/rooms` similarly matches `er.creator_user_id = $1` unconditionally.
- **Recommended Fix:** In `isRoomOrgAdminOrCreator` and `GET /api/rooms`, only grant creator access automatically when `organization_id IS NULL`; otherwise require `EXISTS (... organization_members ... status = 'active')` (plus admin/owner/creator active-member role check).

#### [H-2] Revoked Organization Member Retains Revoke & Invite Control Over Org Batches
- **Location:** `src/app/api/batches/[id]/revoke/route.ts:75-79`, `src/app/api/batches/[id]/invite/route.ts:115-118, 157-200`
- **Reproduction & Observed Output:** Revoked User B called `POST /api/batches/${batchBId}/revoke` on an org dropbox-invite batch created while active and received **`200 OK`**. Static inspection confirms `POST /api/batches/[id]/invite` also skips active org membership when `batch.creator_user_id === session.user.id`.
- **Recommended Fix:** Require `batch.member_status === "active"` whenever `batch.organization_id !== null` in both `revoke` and `invite` routes (and audit `GET /api/batches` / `[id]` for parity).

#### [H-3] Revoked / Demoted Org Admin Retains Read, Test & Delete Access to Org Webhooks
- **Location:** `src/app/api/developer/webhooks/route.ts:63`, `[id]/route.ts:33`, `[id]/deliveries/route.ts:41`, `[id]/test/route.ts:47`
- **Reproduction & Observed Output:** After revocation, User B saw Org Webhook B in `GET /api/developer/webhooks` (`revokedB_read_org_webhooks_contains: true`) and successfully deleted it via `DELETE /api/developer/webhooks/${webhookBId}` (**`200 OK`**).
- **Root Cause:** Ownership predicate checks `w.user_id = $2 OR (w.organization_id IS NOT NULL AND EXISTS (...))` without restricting `w.user_id = $2` to `w.organization_id IS NULL`.
- **Recommended Fix:** Change predicate across all four routes to `(w.organization_id IS NULL AND w.user_id = $2) OR (w.organization_id IS NOT NULL AND EXISTS (... om.status = 'active' AND om.role IN ('owner', 'admin')))`.

#### [H-4] Operator Account Takeover & Passkey Bypass via Email-Only Password Reset
- **Location:** `src/app/api/auth/password-reset/request/route.ts:76-109`, `complete/route.ts:134-147, 192-197`, `src/lib/operator/step-up.ts:193-216`
- **Reproduction & Observed Output:** Submitting `POST /api/auth/password-reset/request` with a valid PoW header for `OPERATOR_EMAIL` returned **`200 OK`**. `password-reset/complete` overwrites `password_verifier_hash` and sets `email_verified_at = COALESCE(email_verified_at, NOW())`. `verifyOperatorCredential` accepts `{ mode: "password", passwordVerifier }` for `/api/operator/unlock` and `/api/operator/step-up/verify` even when WebAuthn passkeys exist (`has_passkeys = true`).
- **Recommended Fix:**
  1. Disallow email-only password resets for `OPERATOR_EMAILS` accounts (require out-of-band / passkey recovery).
  2. Enforce passkey-only verification in `verifyOperatorCredential` whenever the operator has enrolled passkeys (and require passkey enrollment for operators in production).

#### [H-5] BYOS Virtual-Host Subdomain SSRF Bypass & Missing Runtime Endpoint Re-Validation
- **Location:** `src/app/api/orgs/[id]/storage/route.ts:221`, `test/route.ts:172`, `src/lib/storage/s3.ts:86-99, 160-221, 235-250`
- **Root Cause:**
  1. When `force_path_style: false`, `assertSafeStorageEndpoint` checks `https://storage.example`, but `S3Client` connects to `https://${bucket}.storage.example`—whose DNS records are never checked.
  2. `resolveStorageBackend` reads `row.endpoint` from Postgres and constructs `S3Client` with zero runtime `assertSafeStorageEndpoint` re-check, allowing post-registration DNS flips to internal IPs.
- **Recommended Fix:** Validate the derived virtual-host hostname (`${bucket}.${host}`) when `force_path_style === false`, re-run `assertSafeStorageEndpoint` inside `resolveStorageBackend` (and before `createPresignedPutUrls` / `DeleteObjects`), and pin DNS resolution where feasible.

#### [H-6] Presigned PUT URLs Omit Signed `ContentLength` ("Denial of Wallet" & 24h Orphan Blobs)
- **Location:** `src/lib/storage/s3.ts:322-329, 505-514`, `src/lib/jobs/handlers.ts:124, 339`
- **Reproduction & Observed Output:**
  1. Free user initialized a `1024` B transfer (`POST /api/transfers/init` -> `201`).
  2. Client uploaded `2,097,152` B (`2 MiB`) directly to the presigned MinIO URL -> **`200 OK`** (`HeadObject` confirmed `2097152` B stored).
  3. Calling `/complete` rejected the mismatch (`400`: `"Upload integrity check failed (size mismatch on chunk(s): 0 (2097152 != 1052))"`), **but `HeadObject` confirmed `oversizedOrphanRemainsInS3AfterCompleteReject: true`**—staying in storage until the 24-hour reaper sweep.
- **Recommended Fix:** Bind exact chunk `ContentLength` (`chunkPlaintextBytes + 28`) into `PutObjectCommand` before `getSignedUrl()` so S3/R2 rejects mismatched PUT payloads natively via SigV4 signature mismatch; purge objects immediately when `/complete` detects tampering; shorten abandoned `pending` reaper TTL (e.g., 2–6 hours vs 24 hours).

#### [H-7] `split_key_email` Violates Strict Server Zero-Knowledge & Co-Locates Keys on SMTP Retry
- **Location:** `src/app/api/transfers/init/route.ts:228-235, 385`, `src/app/api/transfers/[id]/send-email/route.ts:96, 189-203`, `src/lib/email/delivery.ts:35-44`
- **Reproduction & Observed Output:** Backend stored `server_key_share` (`Key_B` = 16 B in Postgres `transfers`) and accepted plaintext `key_a` in `POST /api/transfers/${skId}/send-email` (`200 OK`). On transient SMTP errors, `sendEmailWithRetryFallback` persists `message.text` and `message.html` (containing `#${key_a}`) into `background_jobs.payload_json`—co-locating `Key_A` and `Key_B` in the same Postgres database.
- **Recommended Fix:** Remove `sendEmailWithRetryFallback` persistence for `split_key_email` (`send-email` should fail fast rather than saving `Key_A` to Postgres), and disclose in `/security` that server-dispatched `split_key_email` relies on transient server delivery (or mandate client-side `mailto:` / manual `Key_A` delivery unless paired with a 2FA PIN).

#### [H-8] Deleting Any Acting Org Member Permanently Breaks Org Governance SHA-256 Audit Chains
- **Location:** `src/lib/db/schema.sql:456`, `src/lib/operator/audit-tools.ts:64-72`
- **Reproduction & Observed Output:** Running `POST /api/operator/audit/verify` on local DB rows containing prior deleted org users returned `valid: false` with **3 broken `org` chains**:
  - `scope_id: 2cbe529d-...`, `broken_at_seq: 4477` (`SHA-256 event_hash mismatch`)
  - `scope_id: 355fe353-...`, `broken_at_seq: 4445` (`SHA-256 event_hash mismatch`)
  - `scope_id: ae59f409-...`, `broken_at_seq: 4458` (`SHA-256 event_hash mismatch`)
- **Root Cause:** `governance_audit_events.actor_user_id` has `ON DELETE SET NULL`, while `event_hash` hashes the original `actor_user_id` UUID string. `verifyGroupedGovernanceAuditRows` only falls back to testing `scopeId` for `"user"` chains—never for `"org"` chains—making deleted users' org events permanently unverifiable.
- **Recommended Fix:** Do NOT FK-nullify `actor_user_id` in immutable audit ledgers (drop FK cascade / store `actor_user_id TEXT` or `UUID` without `ON DELETE SET NULL`, or preserve pre-delete snapshot UUID in `actor_user_id_hash` / metadata).

#### [H-9] Unbounded `background_jobs` Growth (~7,200 Idle Rows/Day) & Missing `transfers(dropbox_id)` Index
- **Location:** `src/lib/jobs/handlers.ts:232-254`, `scripts/worker.mjs:92-125`, `src/lib/db/schema.sql:192-193,591-596`, `src/lib/operator/phase2-service.ts:168,193-198`, `src/lib/operator/service.ts:1362-1427`
- **Evidence:**
  1. Worker enqueues `reaper.sweep` every 60s and `webhooks.dispatch` every 15s (`7,200 completed rows/day = ~2.63M rows/year` even with zero users), and `runReaperSweep` never prunes `completed` `background_jobs`.
  2. Live `EXPLAIN (ANALYZE, BUFFERS)` on `/api/operator/resources?kind=dropbox` (`402` dropboxes, `1,584` transfers) confirmed `SubPlan 3 -> Seq Scan on transfers (Filter: storage_purged_at IS NULL AND dropbox_id = d.id)`, consuming **`875` shared buffer hits** for 25 rows because `transfers(dropbox_id)` has no index.
- **Recommended Fix:** Add `CREATE INDEX idx_transfers_dropbox ON transfers(dropbox_id) WHERE dropbox_id IS NOT NULL;`, add partial `idx_background_jobs_pending ON background_jobs(run_at ASC) WHERE status IN ('pending', 'failed')`, prune completed `background_jobs` older than 7 days inside `runReaperSweep()`, and avoid running `COUNT(*) OVER()` + correlated subqueries across all rows in `listOperatorUsers`/`listOperatorResources`.

---

### MEDIUM Findings (11)

1. **[M-1] DNS Rebinding TOCTOU (`src/lib/security/ssrf.ts:347-400`, `src/lib/webhooks/test-delivery.ts:159`, `src/lib/jobs/handlers.ts:501`):** `assertSafeTargetUrl` resolves DNS and discards the IP before `fetch()`/`S3Client` re-resolves DNS independently. **Fix:** Pin the validated IP in a custom undici/HTTPS dispatcher preserving `Host` & TLS SNI.
2. **[M-2] Password Change & Resets Leave `gw_live_*` API Keys Valid (`src/app/api/auth/password/change/route.ts:403-409`, `password-reset/complete/route.ts:181-197`, `recovery/complete/route.ts:100-110`, `passkey-reset/complete/route.ts:406-423`, `src/lib/operator/service.ts:1605-1614`):** Live verified `apiKeyStillValidAfterPasswordChangeStatus: 200`. **Fix:** Revoke `api_keys` (`SET revoked_at = NOW()`) on password/recovery resets (and revoke/optionally revoke on password change and operator `revokeSessions`).
3. **[M-3] `X-Forwarded-For` Leftmost-Hop Trust & Login Rate-Limit Gaps (`src/lib/security/ip-hash.ts:24-39`, `src/app/api/auth/login/route.ts:21-68`):** Spoofing a fake first XFF IP bypasses IP rate limits and IP blocklists behind append proxies; `/api/auth/login` lacks per-email throttling and `isIpHashBlocked`. **Fix:** Configure `TRUSTED_PROXY_HOPS` / edge-verified IP header extraction, add per-email login throttling, and enforce `isIpHashBlocked` on login.
4. **[M-4] Org-Scoped `gw_live_*` API Keys Access Personal `outbound_link` Transfers (`src/lib/auth/context.ts:238-255`, `src/app/api/transfers/route.ts:115-124`):** Live verified `orgKeyA_lists_personal_outbound: true`. **Fix:** Persist `transfers.organization_id` at `/init` and require exact equality when `auth.apiKeyOrganizationId !== null`.
5. **[M-5] Missing Server-Side CSRF `Origin` / `Sec-Fetch-Site` Checks (`src/proxy.ts`, `src/lib/auth/session.ts:128`):** Live verified `POST /api/transfers/[id]/burn` with `Origin: https://evil.example` returned **`200 OK`**. **Fix:** Enforce same-origin `Origin`/`Sec-Fetch-Site` validation in `src/proxy.ts` for all cookie-authenticated mutating `/api/*` requests.
6. **[M-6] Unhandled HTTP 500 Crash on Negative `total_size_bytes` (`src/lib/transfers/validation.ts:106-107`):** Live fuzzing `negative_chunk_init` (`{ chunk_count: -5, total_size_bytes: -10, ttl_seconds: -1 }`) returned **HTTP `500`** (`GatewardCryptoError: totalSizeBytes must be a non-negative safe integer.` inside Zod v4 `.superRefine`). **Fix:** Guard `if (data.total_size_bytes < 0 || !Number.isSafeInteger(data.total_size_bytes)) return;` before calling `calculateChunkCount()` in `.superRefine` (and check dropbox schemas).
7. **[M-7] Free-Tier 7-Day TTL Bypass via `burn_after_view: true` & Room Pending-Upload Quota Race (`src/lib/entitlements/enforce.ts:85`, `src/app/api/rooms/[id]/items/init/route.ts:149-157`):** Live verified `freeTierBurn30DayTtlBypassStatus: 201` (`ttl_seconds: 2592000` accepted on Free account). Concurrent pending room uploads also race against `used_bytes`. **Fix:** Remove `!params.burnAfterView` bypass in `enforce.ts:85`; include `SUM(total_size_bytes)` of `pending` room items in `/items/init`.
8. **[M-8] Loopback `NEXT_PUBLIC_APP_URL` Silently Disables Production Boot Validation & Unlocks Dev Crypto Fallbacks (`src/lib/config/env-check.ts:654-670`, `ed25519.ts:34-48`, `byos-crypto.ts:15-29`, `secret-crypto.ts:13-27`):** **Fix:** Only allow loopback exemptions when `NODE_ENV !== "production"` (or require explicit test/audit flag).
9. **[M-9] `dropbox_id` `/init` Racy Check-Then-Act Permits Storage Amplification Under Concurrent Submissions (`src/app/api/dropboxes/[id]/init/route.ts:102-197`):** Live Race #2 allowed `15/15` `/init` (`201`) against `max_submissions = 1`, uploading 15 S3 objects before `/complete` atomically gated `1/15` (`200`). **Fix:** Either lock dropbox row / reserve pending slots (bounded by e.g. `max_submissions + buffer`) or tighten unfinalized pending reaper TTL.
10. **[M-10] Six Additional Unpruned Tables, Unbounded Governance Verifier & Reaper Seq Scans (`src/lib/jobs/handlers.ts:207-254,362-368`, `src/lib/operator/audit-tools.ts:101-130`):** `sessions`, `webauthn_challenges`, `recovery_challenges`, `operator_sandbox_sessions`, `webhook_deliveries`, and `billing_webhook_events` are never pruned; `verifyAllGovernanceAuditChains` loads 100% of `governance_audit_events` into RAM; `runReaperSweep` runs seq-scans on `transfers` without `storage_purged_at IS NULL`. **Fix:** Add Reaper retention deletes, keyset/streaming audit verification, `(event_type, seq DESC)` index, and `storage_purged_at IS NULL` predicates.
11. **[M-11] Worker Completion Lacks Fencing Token & Webhook Batch Timeout Exceeds Lease (`src/lib/jobs/worker.ts:228-271`, `src/lib/jobs/handlers.ts:74-75,469,482`, `scripts/worker.mjs:106-118`):** `UPDATE background_jobs ... WHERE id = $1` lacks `AND locked_by = $2 AND status = 'running'`; sequential `50 × 10s = 500s` webhook batch exceeds the 2m webhook lease & 5m job lock. **Fix:** Add `locked_by` fencing predicate, process webhooks concurrently or in batches <=10, and add partial unique index for periodic jobs.

---

### LOW Findings (8)

1. **[L-1] Runtime & Container Base Image Hygiene (`Dockerfile:4-21`):** Uses mutable tag `node:22.18-alpine` (below Nov 11, 2026 floor `22.23.5`); host runs Node `v26.13.0` (1 patch behind `26.13.1`); `npm audit --omit=dev` shows `0` prod vulnerabilities (`cross-spawn` critical advisory `GHSA-ghv9-86vm-4v8m` in devDeps only). **Fix:** Pin `Dockerfile` to `node:22.23.5-alpine@sha256:...` (or Node 24 LTS digest) and run `npm audit fix`.
2. **[L-2] `/security` & `/legal/privacy` Claim Discrepancies (`src/app/(public)/security/page.tsx:22,89`, `legal/privacy/page.tsx:55-80`):** Intake *prompts* (`intake_schema_json`), `dropboxes.title`, `reminder_email`, attestation labels, and operator metadata search visibility should be accurately described; update `/security` `7-day` TTL text to match 7d Free / 30d Pro-Team.
3. **[L-3] `/recovery` `"Email reset"` Tab Wrapping (`src/app/(auth)/recovery/page.tsx:9`, `RecoveryForm.tsx:281-425,483`, `Tabs.tsx:83`):** `maxWidth="md"` leaves `446px` card inner width, causing `"Email reset"` to wrap below `"Recovery Key"` + `"Passkey"` badges. **Fix:** Use `maxWidth="lg"` on `/recovery` or compact tab spacing/subtitles.
4. **[L-4] Unguarded Dev Fallbacks & Adapter Label Leak (`src/lib/billing/stripe.ts:27-36`, `mailer.ts:51-57`, `pow.ts:72-81`, `billing/provider.ts:154-159`):** Add `NODE_ENV !== "production"` guards on remaining fallbacks and hide `local_dev_simulator` identifier from production billing status.
5. **[L-5] Revoked Former Org Owner Access via `transfers.recipient_id` (`src/app/api/dropboxes/[id]/init/route.ts:238`, `transfers/route.ts:113`, `[id]/label/route.ts:62`, `[id]/attestation/route.ts:57`):** Require active org membership when `dropbox.organization_id IS NOT NULL`.
6. **[L-6] Minor SSRF/PoW Edge Cases (`src/lib/security/ssrf.ts:192-248,306-315`, `pow.ts:72-81`):** Strip trailing FQDN dots before suffix check; block NAT64 `64:ff9b::/96` & `fec0::/10`; throw in production if `POW_HMAC_SECRET`/`IP_HASH_PEPPER` both missing.
7. **[L-7] Minor Auth/Header Hardening (`src/lib/operator/auth.ts:62-79`, `login/route.ts:54`, `src/proxy.ts:46-50`):** Restrict `sanitizeOperatorNextPath` to `=== "/operator" || startsWith("/operator/")`; run dummy Argon2id check on missing email to close timing side-channel; evaluate explicit `Cache-Control: private, no-store` in `proxy.ts` for authenticated HTML routes (currently `next` already emits `private, no-cache, no-store, max-age=0, must-revalidate` dynamically).
8. **[L-8] Argon2id Verification Inside `/reveal` Lock (`src/app/api/transfers/[id]/reveal/route.ts:259,283`, `src/lib/db/index.ts:63`):** Verify static `pin_verifier_hash` or isolate pool contention so burst PIN/OTP failures do not hold 10-connection PG pool slots unnecessarily.

---

## 4. Concurrency & Chaos Results

### Race Condition Tests (Live Execution)
| Test | Concurrency | Exact Result | Verdict |
|---|---|---|---|
| **Race #1a:** Burn-After-View double-download (`POST /api/transfers/[id]/reveal`) | 20 simultaneous requests (distinct IPs) | **`200 OK`: `1`**, **`410 Gone`: `19`** | **PASS** (Atomic `FOR UPDATE OF t`) |
| **Race #1b:** `max_downloads = 1` double-download (`POST /api/transfers/[id]/reveal`) | 20 simultaneous requests (distinct IPs) | **`200 OK`: `1`**, **`410 Gone`: `19`** | **PASS** (Atomic `FOR UPDATE OF t`) |
| **Race #2:** `max_submissions = 1` dropbox over-submission | 15 simultaneous `/init` -> `/complete` (distinct IPs) | **`/init`: `15x 201`**; **`/complete`: `1x 200`, `14x 410`**; DB `submission_count = 1` | **WARN (M-9)** (`/complete` strictly atomic, `/init` leaks 14 temporary S3 blobs) |
| **Race #3:** Concurrent SHA-256 governance audit chain writes (`POST /api/operator/blocklist` + `/api/operator/audit/verify`) | 25 simultaneous writes on same operator chain | **`25x 201 OK`**; `/api/operator/audit/verify`: `valid: true`, `chains_checked: 1`, `events_checked: 27`, `broken_chains: []` | **PASS** (clean chain); **FAIL (H-8)** when deleted users leave `NULL` `actor_user_id` on `org` chains (`valid: false` on 3 pre-existing org chains) |
| **Race #4:** Duplicate signed Stripe webhooks (`POST /api/billing/webhooks/stripe`) | 5 simultaneous + 1 sequential replay | Parallel: **`5x 200`** (`1` `duplicate: false`, `4` `duplicate: true`); Sequential: **`200` (`duplicate: true`)** | **PASS** |

### Chaos & Failure-Mode Scenarios (Live Execution)
| Scenario | Method | Observed Result | Verdict |
|---|---|---|---|
| **Chaos #1:** Abandoned mid-upload purge | Uploaded partial transfer & room item chunks to MinIO without `/complete`; aged 25h; called `POST /api/internal/reaper` | Transfer marked `expired` + `storage_purged_at` set, MinIO `HeadObject` missing (`true`); pending `room_items` row deleted, MinIO object missing (`true`). | **PASS** |
| **Chaos #2:** Worker crash & stale lock recovery | Inserted `reaper.sweep` job with `status='running'`, `locked_at = NOW() - INTERVAL '10 minutes'`, `locked_by='crashed-audit-worker'` | Live `scripts/worker.mjs` reclaimed stale lock after 5m threshold and finished job (`status: 'completed'`, `attempts: 2`, `locked_by: null`). | **PASS** |
| **Chaos #3:** Downstream webhook outage, `302` redirect block, dead-letter PII scrub & retry | Mock server (`127.0.0.1:3999`) `/redirect` (302 -> MinIO), `/500` -> `/200`; stale dead-letter `email.send` + `reminder.send` jobs | `email.send` `payload_json` scrubbed to `{}` (`true`); `transfers.reminder_email` nulled + `reminder_scrubbed_at` set (`true`); `/redirect` dead-lettered (`last_status_code: 302`, `"HTTP 302 redirect rejected by webhook SSRF policy."`); `/500` dead-lettered at attempt 5; flipped to `/200` & retried via `/api/operator/queues/jobs/[id]/retry` (`200`) -> `webhook_deliveries.status = 'delivered'` (`200`). | **PASS** |
| **Chaos #4:** Live 5s Maintenance Countdown, session revocation & operator immunity | Scheduled `maintenance_mode: true, countdown_seconds: 5, maintenance_revoke_sessions: true` with active normal user + unlocked operator | During 5s countdown: `/api/system/status` returned `maintenance_state: "countdown"` and normal user `/api/auth/me` returned `200`. After 6.2s: normal user received `503` on `/` & `/api/transfers` and had `0` sessions remaining; operator retained **`200 OK`** on `/api/operator/overview` and `/app`, then disabled maintenance cleanly. | **PASS** |

---

## 5. Load & Stress Test Telemetry

Custom high-concurrency Node.js load driver against `NODE_ENV=production` (`next start -p 3005`, `DB max pool = 10`) + `scripts/worker.mjs`:

### Resource Telemetry Summary
| Checkpoint | Web RSS (MB) | Web heapUsed (MB) | Worker RSS (MB) | Worker heapUsed (MB) | PG Connections (`total / active / idle`) |
|---|---:|---:|---:|---:|---|
| **Baseline (Pre-Load)** | 141.43 | 65.91 | 100.54 | 25.89 | 3 / 1 / 2 |
| **Stage A Peak (5 workers, 20s)** | 562.17 | 234.60 | 104.47 | 27.02 | 12 / 1 / 11 |
| **Stage B Peak (30 workers, 45s)** | 571.26 | 217.19 | 104.47 | 27.09 | 12 / 4 / 11 |
| **Stage C Peak (100 workers, 30s)** | 608.68 | 276.15 | 89.59 | 23.68 | 12 / 6 / 11 |
| **Post-Load (+10s cool-down)** | 609.35 | 208.29 | 89.25 | 23.55 | 12 / 1 / 11 |

*(Zero connection-pool timeouts, zero `5xx` errors, and zero unexpected exceptions across **38,267** total load requests.)*

### Stage A — Smoke Load (5 Concurrent Workers, 20.00s) — **7,147 requests, 357.35 RPS**
| Endpoint Group | Requests | RPS | Status Distribution | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---|---:|---:|---:|---:|---:|
| `GET /` | 2,381 | 119.05 | `200`: 2,381 | 8.88 | 23.93 | 34.66 | 47.61 | 65.74 |
| `GET /api/health` | 2,385 | 119.25 | `200`: 2,385 | 4.33 | 10.29 | 15.78 | 21.65 | 47.55 |
| `GET /api/system/status` | 2,381 | 119.05 | `200`: 2,381 | 1.73 | 5.46 | 13.01 | 16.66 | 29.66 |

### Stage B — Realistic Mixed Production Load (30 Concurrent Workers, 45.03s) — **14,382 requests, 319.37 RPS**
| Endpoint Group | Requests | RPS | Status Distribution | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---|---:|---:|---:|---:|---:|
| `GET /` | 2,870 | 63.73 | `200`: 2,870 | 9.07 | 268.43 | 375.39 | 399.96 | 443.23 |
| `GET /api/health` | 1,442 | 32.02 | `200`: 1,442 | 9.05 | 32.26 | 46.66 | 98.72 | 150.78 |
| `GET /api/system/status` | 2,884 | 64.04 | `200`: 2,884 | 2.44 | 24.79 | 35.52 | 43.69 | 77.72 |
| `GET /api/transfers` (auth) | 4,321 | 95.95 | `200`: 4,321 | 18.82 | 57.12 | 75.40 | 86.27 | 180.29 |
| `GET /api/auth/me` | 1,434 | 31.84 | `200`: 1,434 | 19.83 | 45.09 | 60.09 | 68.00 | 113.46 |
| `GET /api/operator/overview` | 1,431 | 31.78 | `200`: 23, `429`: 1,408 *(expected 60/5m cap)* | 37.22 | 83.88 | 114.82 | 266.78 | 329.54 |

### Stage C — Burst / Spike Stress (100 Concurrent Workers, 30.11s) — **16,738 requests, 555.90 RPS**
| Endpoint Group | Requests | RPS | Status Distribution | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---:|---:|---|---:|---:|---:|---:|---:|
| `GET /api/system/status` | 5,570 | 184.99 | `200`: 5,570 | 2.45 | 28.62 | 92.14 | 157.06 | 206.51 |
| `GET /api/health` | 2,831 | 94.02 | `200`: 2,831 | 82.18 | 177.06 | 261.70 | 305.26 | 337.32 |
| `GET /api/auth/me` | 5,598 | 185.92 | `200`: 5,598 | 107.88 | 305.46 | 390.32 | 439.77 | 534.92 |
| `POST /api/auth/login` (5 IPs) | 2,739 | 90.97 | `401`: 50, `429`: 2,689 *(10/IP limit)* | 93.33 | 208.62 | 330.71 | 461.19 | 488.26 |

---

## 6. Database Performance & Bloat Matrix

### `EXPLAIN (ANALYZE, BUFFERS)` Summary (Seeded DB: 528 users, 1,584 transfers, 402 dropboxes, 1,166 background_jobs, 260 rate_limits)
| Query | Exec Time (ms) | Buffers (`hit`) | Observed Plan & Index Diagnosis |
|---|---:|---:|---|
| **1. `getCurrentSession`** | `0.070` | `7` | Optimal at scale via `sessions(token_hash)` `UNIQUE` + `users_pkey` + `operator_sandbox_sessions_pkey` (chose seq scan on 11 tiny `sessions` rows locally). |
| **2a. Transfer fetch by ID (`/info`)** | `0.063` | `4` | **Optimal:** `Index Scan using transfers_pkey` + `Index Only Scan using idx_transfer_attestations_transfer_step`. |
| **2b. Active user transfers (`GET /api/transfers`)** | `0.070` | `19` | `BitmapOr` across `idx_transfers_sender` + `idx_transfers_recipient` followed by `Sort`. Scans all historical user transfers prior to JS status filter. |
| **3. `background_jobs` claim (`claimNextJobs`)** | `0.092` | `24` | `Bitmap Index Scan on idx_background_jobs_due` + `Sort` + `LockRows`. Index is **non-partial**, so millions of completed jobs bloat it. |
| **4. `rate_limits` window check** | `0.056` | `2` | **Optimal:** `Index Only Scan using idx_rate_limits_bucket_created` (`Heap Fetches: 0`). |
| **5. `/api/operator/users`** | `1.272` | **`970`** | **Scalability Risk:** `Seq Scan on users` (`ILIKE '%q%'`) + `WindowAgg` (`COUNT(*) OVER()`) before `LIMIT` + 4 correlated subqueries (`sessions` seq scan + two `transfers` `BitmapOr` per row). |
| **6a. `/api/operator/resources` (`transfer`)** | `1.011` | `78` | **Scalability Risk:** `Seq Scan on transfers` + `Seq Scan on users` (`ILIKE '%q%'`) + `WindowAgg` + `Seq Scan on abuse_reports`. |
| **6b. `/api/operator/resources` (`dropbox`)** | **`2.158`** | **`918`** | **Severe Bottleneck (H-9):** Missing index on `transfers(dropbox_id)` forces correlated `Seq Scan on transfers` (`875` buffers for 25 rows; `O(dropboxes * transfers)` before `LIMIT`). |
| **7. `governance_audit_events` verify** | `0.117` | `10` | Reads **100% of table** (`Seq Scan` + `Sort`) unbounded into Node RAM (`OOM` risk long-term); `seq` ordering index exists (`idx_governance_audit_scope_seq`) when filtered or using `BIGINT` `seq`. |

### Recommended Indexes
1. `CREATE INDEX CONCURRENTLY idx_transfers_dropbox ON transfers(dropbox_id) WHERE dropbox_id IS NOT NULL;`
2. `CREATE INDEX CONCURRENTLY idx_background_jobs_pending ON background_jobs(run_at ASC) WHERE status IN ('pending', 'failed');` (and index `job_type` for periodic checks)
3. `CREATE INDEX CONCURRENTLY idx_users_created_at_desc ON users(created_at DESC);` + `pg_trgm` GIN index on `users(email gin_trgm_ops)`
4. `CREATE INDEX CONCURRENTLY idx_transfers_created_at_desc ON transfers(created_at DESC);` & `idx_dropboxes_created_at_desc ON dropboxes(created_at DESC);` & `idx_exchange_rooms_created_at_desc ON exchange_rooms(created_at DESC);`
5. `CREATE INDEX CONCURRENTLY idx_sessions_user_expires ON sessions(user_id, expires_at);`
6. `CREATE INDEX CONCURRENTLY idx_governance_audit_event_seq ON governance_audit_events(event_type, seq DESC);`

### Table-by-Table Reaper & Bloat Audit (11 Ephemeral / Queue / Utility Tables)
| # | Table | Pruning Status | Exact Window / File Reference |
|---:|---|---|---|
| 1 | `rate_limits` | **Pruned Automatically** | Immediate on expiry (`expires_at <= NOW()`), every 60s (`src/lib/jobs/handlers.ts:237-239`). |
| 2 | `pow_consumed_nonces` | **Pruned Automatically** | Immediate on expiry (`expires_at <= NOW()`), every 60s (`src/lib/jobs/handlers.ts:242`). |
| 3 | `sessions` | **NOT PRUNED (Bloat Risk)** | Expired 7-day sessions never swept (`idx_sessions_expires` exists, zero `DELETE` in `runReaperSweep`). |
| 4 | `webauthn_challenges` | **NOT PRUNED (Bloat Risk)** | Unconsumed 5-min challenges never swept (`schema.sql:329`). |
| 5 | `recovery_challenges` | **NOT PRUNED (Bloat Risk)** | Abandoned recovery challenges never swept (`schema.sql:340`). |
| 6 | `password_reset_tokens` | **Pruned Automatically** | Immediate on expiry or consumption (`expires_at <= NOW() OR consumed_at IS NOT NULL`) (`src/lib/jobs/handlers.ts:244-247`). |
| 7 | `email_change_tokens` | **Pruned Automatically** | Immediate on expiry or consumption (`expires_at <= NOW() OR consumed_at IS NOT NULL`) (`src/lib/jobs/handlers.ts:249-252`). |
| 8 | `operator_sandbox_sessions` | **NOT PRUNED (Bloat Risk)** | Expired 60-min sandbox rows remain until manual exit/publish (`schema.sql:1069`). |
| 9 | Completed `background_jobs` | **NOT PRUNED (High Bloat Risk)** | Accumulates **7,200 rows/day (~2.63M/yr)** idle from periodic `reaper.sweep` (60s) + `webhooks.dispatch` (15s) (`scripts/worker.mjs:92-125`). |
| 10 | `webhook_deliveries` | **NOT PRUNED (Bloat Risk)** | Zero `DELETE FROM webhook_deliveries` anywhere; `payload_json` retained forever (`schema.sql:414-425`). |
| 11 | `billing_webhook_events` | **NOT PRUNED (Bloat Risk — Low Vol)** | Zero `DELETE` in `src/` (intentionally kept for idempotency; prune >30d safe after Stripe retry window). |

---

## 7. Full Automated Test Suite Results (Clean Post-Audit Tree)

- **Database Cleanup & Migrations:** Temporary audit scripts (`scripts/_tmp_audit.mjs`, `scripts/_tmp_mem_probe.mjs`, `scripts/_tmp_race3.mjs`) deleted, synthetic Postgres rows truncated, MinIO audit objects purged, and `npm run db:migrate` run **twice** -> `Database schema is up to date.` (exit code `0`).
- **TypeScript (`npm run typecheck`):** **PASS** (`0` errors).
- **ESLint (`npm run lint`):** **PASS** (`0` errors, `0` warnings).
- **Unit & Security Audit Tests (`npm test`):** **PASS** — **91 passed (91)** test files, **368 passed (368)** tests (including `security-audit.test.ts`, `auth.test.ts`, `phase2.test.ts`, `phase3.test.ts`, `phase4.test.ts`).
- **Production Build (`npm run build`):** **PASS** — clean Next.js `16.4.6` Turbopack production build.
- **Full API End-to-End (`npm run test:e2e`):** **PASS** — `ALL GATEWARD E2E REGRESSION TESTS PASSED!` (`[1/29]` through `[33/33]`, exit code `0`).
- **Full Playwright Browser Suite (`npx playwright test`):** **PASS** — **15 passed (41.4s)** across `e2e/01-signup-recovery.spec.ts` through `e2e/12-m26-prefs-abuse-operator.spec.ts` with zero console/page/CSP errors.
- **Working Tree Integrity:** `git status --short` confirms zero modified tracked files (`system-health-stress-report.md` only).
