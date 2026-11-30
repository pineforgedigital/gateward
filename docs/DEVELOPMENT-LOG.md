# Gateward — Development Log & Next-Steps Backlog

- **Purpose:** One running document to track what has shipped, what's in flight, what needs work next, and every change made along the way.
- **How to use:** Update the **Change Log** (section 7) on *every* add / change / removal. When a backlog item ships, change its status and link the log entry.
- **Status legend:** `Open` · `In progress` · `Done` · `Blocked` · `Needs decision`
- **Priority legend:** **P0** = fix before anything else · **P1** = before production launch · **P2** = next milestone or two · **P3** = nice to have / later

---

## 1. Current snapshot (as of 2026-11-29)

| Item | State |
| :--- | :--- |
| Last commit on `main` | `cc53c92` — M23 In-Browser Document Power Tools & Hardened Viewing |
| Milestones shipped | M2 → M23 |
| Uncommitted work | **M24A: Resumable Chunked Transfers & Recipient Experience Polish** (pausable/resumable chunked uploads with live telemetry and offline/online recovery on `/app/send` & `/u/[id]`, per-chunk backoff retries + RAM/OPFS download interruption recovery on `/d/[id]` & `/r/[id]`, Option A zero-oracle recipient cards with one-click request-new-link helper, mobile CTA polish, unit tests + Playwright spec `08`) |
| Unit tests | 69 files / 263 tests passing (incl. `resilient-transfer.test.ts`, `recovery-message.test.ts`, updated `uploader.test.ts`, `security-audit.test.ts`) |
| Typecheck / lint | 0 errors / 0 errors, 0 warnings |
| E2E suite | 31 Node `fetch`-based sections (`scripts/e2e-verify.mjs`) + 8 Playwright real-browser smoke specs (`e2e/*.spec.ts`, verified in both `next start` and `next dev` Strict Mode) |
| DB migrations | `0001` → `0022` |
| API routes | 121 `route.ts` handlers |
| App pages | 43 `page.tsx` routes (public, auth, `/app/*`, `/d`, `/u`, `/r`, `/p`) |
| CI | GitHub Actions: `npm test`, typecheck, lint, build (no DB, no e2e) |

---

## 2. P0 — Fix / finish now

| # | Item | Why | Status |
| :--- | :--- | :--- | :--- |
| P0-1 | **Password reset link has the same Strict Mode bug** (`src/components/auth/ResetPasswordForm.tsx`) | Fixed via `consumeUrlToken` in `fragment-key-cache.ts` (preserves `#fragment`/`?token=` in RAM before scrubbing, clears on `pagehide`/clean unmount). Migrated `VerifyEmailForm.tsx` to `consumeUrlToken` too and added regression tests. | Done |
| P0-2 | **Finish the verification gate for the `/d/[id]` fix** | Automated gate passed (`typecheck`, `lint`, 61/230 `test`, `build`, 29/29 `test:e2e`) and committed. | Done |
| P0-3 | **Land M20C** | Copy audit passed (zero "unhackable" claims; all HIPAA/PHI mentions are explicit prohibition disclaimers), full automated gate passed, and landed on `main`. | Done |
| P0-4 | **Audit every hash/query scrubber for the same pattern** | Audited all `history.replaceState` calls in `src/`. All 3 scrubbers (`RevealTransferClient`, `ResetPasswordForm`, `VerifyEmailForm`) now go through `fragment-key-cache.ts`, and `security-audit.test.ts` fails if raw `history.replaceState(` appears anywhere else in non-test `src/`. | Done |

---

## 3. P1 — Before production launch

### 3.1 Testing & quality gaps
| # | Item | Notes | Status |
| :--- | :--- | :--- | :--- |
| P1-1 | **Real-browser E2E smoke tests** | **M21A complete:** Added `@playwright/test`, `playwright.config.ts`, `scripts/run-playwright-dev.mjs`, strict-CSP/console-error guard fixtures (`e2e/fixtures.ts`), and 5 real-browser smoke specs (`e2e/01-*.spec.ts` → `e2e/05-*.spec.ts`). Verified 5/5 in both `test:browser` (`next start`) and `test:browser:dev` (`next dev` Strict Mode). | Done |
| P1-2 | **CI parity with the local verification gate** | CI skips `db:migrate` (run twice for idempotency) and `test:e2e`. Add a Postgres + MinIO + Mailpit service job so the full gate runs on every PR. | Open |
| P1-3 | **Component-level tests** | **Skipped for now:** skip adding a Vitest DOM environment (`jsdom`); revisit only if a specific hook/UI gap arises beyond Playwright smoke tests. | Skipped |
| P1-4 | **Break up monolith components** | **M21B complete (Batches 1 & 2):** Decomposed all 9 large client components into co-located hooks and focused presentational subcomponents. Batch 1: `BulkDispatchTab.tsx`, `TeamConsole.tsx`, `AuditLogConsole.tsx`, `AccountSecurityPanel.tsx`. Batch 2: `DropboxesConsole.tsx`, `SendTransferForm.tsx`, `TransferDetailDrawer.tsx`, `PublicDropboxUploader.tsx`, `RevealTransferClient.tsx`. | Done |

### 3.2 Documentation drift (docs no longer match the product)
| # | Item | Notes | Status |
| :--- | :--- | :--- | :--- |
| P1-5 | **`06-SITEMAP-UI.md` is out of date** | **M21C complete:** Updated to v2.0 covering the **Crisp Light** design system (`#F7F9FC`, `#FFFFFF`, `#0A2540`, Indigo `#4F46E5`, sentence-case typography, progressive disclosure) and all 43 routes across public, auth, `/app/*`, and `/d`, `/u`, `/r`, `/p`. | Done |
| P1-6 | **`01-PRD.md` still "Draft v1" with the Q1–Q4 roadmap** | **M21C complete:** Rewritten as v1.x PRD reflecting all shipped capabilities (outbound transfers, dropboxes, exchange rooms, matters, Shamir quorum, BYOS, bulk dispatch, privacy tools, attestations, compliance packs, CLI, API/webhooks), plan matrix, strict non-goals, and remaining v1.0 launch scope. | Done |
| P1-7 | **`03-THREAT-MODEL.md` misses newer surfaces** | **M21C complete:** Updated to v2.0 with threat/defense coverage for `fragment-key-cache.ts` Strict Mode handling, Exchange Rooms, BYOS storage, custom domain tenant isolation, API keys + webhook SSRF guard, PoW anti-abuse, bulk dispatch, image redaction/PII scanner limits, compliance packs, and exact CSP headers. | Done |
| P1-8 | **`04-ARCHITECTURE.md` / `05-DATABASE-API.md`** | **M21C complete:** Updated both to v2.0 covering migrations `0001`–`0020`, all 41 tables, `scripts/worker.mjs` (`SKIP LOCKED` daemon), all 120 API routes, all 31 rate-limit policies, and linking `docs/PROTOCOL.md` as the frozen wire-protocol source of truth. | Done |
| P1-9 | **`README.md` is just `# gateward`** | **M21C complete:** Replaced placeholder with developer quickstart (Docker Postgres/MinIO/Mailpit, `.env.example`), scripts table (`test:browser` / `test:browser:dev`), verification gate, repository layout, and `/docs/` index. | Done |
| P1-10 | **Room key fragment policy is undocumented** | **M21C complete:** Explicitly documented the locked `P1-10` decision to keep `#<roomKey>` in the `/r/[id]` URL for multi-day guest reloads/bookmarks, its trade-offs, and compensating controls in `docs/03-THREAT-MODEL.md`. | Done |

### 3.3 Production readiness
| # | Item | Notes | Status |
| :--- | :--- | :--- | :--- |
| P1-11 | **Production deployment plan** | **Decision locked:** Docker standalone containers (web + worker) on Railway or Fly.io, managed Postgres, Cloudflare R2 (versioning disabled), and Resend/Postmark SMTP. Write the deployment runbook and DNS/TLS/secrets setup in P1. | Open |
| P1-12 | **Production env hardening checklist** | Make sure dev-only flags are off and enforced at boot: `ENABLE_DEV_BILLING_SIMULATOR`, `ALLOW_DEV_LOOPBACK_WEBHOOKS`, `ALLOW_DEV_LOOPBACK_STORAGE`, `ALLOW_DEV_DOMAIN_VERIFY_OVERRIDE`. Required secrets present (`RECEIPT_SIGNING_PRIVATE_KEY`, `POW_HMAC_SECRET`, `BYOS_CREDENTIAL_ENCRYPTION_KEY`, …). Consider a startup self-check that refuses to boot if these are wrong. | Open |
| P1-13 | **Key rotation runbooks** | How to rotate `IP_HASH_PEPPER`, `POW_HMAC_SECRET`, webhook/BYOS envelope keys, and the Ed25519 receipt signing key without breaking existing receipts or `/verify`. | Open |
| P1-14 | **Observability & alerting** | `/health` + `/metrics` exist (M11). Still needed: dashboards/alerts for reaper lag, job dead-letter queue, storage growth, 5xx rate, rate-limit spikes. Make sure no PII or IDs leak into metrics labels. | Open |
| P1-15 | **Backups vs. ephemerality** | **Decision locked:** zero backups/versioning on R2 ciphertext blobs; 7-day rolling Postgres backups (metadata only, zero plaintext/keys). Document transparently in the Privacy Policy. | Open |
| P1-16 | **Independent security review** | PRD Q4 calls for a threat-model audit. Consider an external crypto/app-sec review of `PROTOCOL.md` + implementation before public launch. | Open |
| P1-17 | **Legal review** | ToS / Privacy / AUP under Pineforge Digital LLC, the no-PHI clause, and the BYOS / custom domain / compliance-pack terms. All public marketing copy (M20B/M20C) checked against "accurate technical claims" rules. | Open |
| P1-18 | **Rate-limit storage scaling** | Rate limits are Postgres-backed (good for multi-instance) but write on every limited request. Load-test the hot paths (`reveal`, `pow_challenge`, `dropbox_public`, `room_info`) and make sure old rate-limit rows are reaped. | Open |

---

## 4. P2 — Next milestones (product & UX ideas)

| # | Idea | Notes | Status |
| :--- | :--- | :--- | :--- |
| P2-1 | **Accessibility pass (WCAG AA)** | Only ~47 `aria-` uses across all components. Audit keyboard navigation, focus traps in drawers/modals (Cmd+K palette, QR, capture, redaction), live regions for encryption/decryption progress, colour contrast in the Crisp Light tokens. | Open |
| P2-2 | **Recipient experience polish** | **M24A complete:** Added pausable/resumable chunked uploads & resilient chunked downloads (`TransferController`, exponential backoff, rolling speed/ETA telemetry, `offline`/`online` recovery, OPFS worker retry, `download_interrupted` RAM retry + buffer/key scrubbing), Option A zero-oracle unavailable vs. `#fragment` incomplete-link cards, one-click `RequestNewLinkHelper`, and mobile responsive CTAs across `/d`, `/u`, `/r`. | Done |
| P2-3 | **Internationalisation groundwork** | Recipients are often non-technical clients. Pull recipient-facing strings into one place so they can be translated later. | Open |
| P2-4 | **Onboarding / first-run guide in `/app`** | Mature feature set (matters, templates, rooms, dropboxes, bulk) can overwhelm new senders. A short checklist or empty-state guidance per console. | Open |
| P2-5 | **Notification preferences** | Per-user control over email notifications (viewed, uploaded, expiring soon, attestation done) — check what's already covered by M15 reminders first. | Open |
| P2-6 | **Integrations** | Slack/Teams "send securely" shortcut, Zapier/n8n via the existing webhooks + scoped API keys, browser extension "share via Gateward". Must keep keys client-side. | Needs decision |
| P2-7 | **CLI distribution** | `bin/gateward.mjs` exists. Publish to npm, version it against the frozen wire protocol (M7), add docs on `/docs`. | Open |
| P2-8 | **Admin / operator console** | Internal-only view for abuse reports, takedown (burn by ID), plan overrides, domain verification, without breaking zero-knowledge. | Open |
| P2-9 | **Abuse reporting flow** | Public "report this link" path on `/d`, `/u`, `/r` that feeds the operator console (P2-8) and burns on confirmed abuse. | Open |
| P2-10 | **Status page & changelog automation** | `/changelog` is hand-written in M20C. Consider generating it from milestone commits/log entries; add a public status page. | Open |

## 5. P3 — Later / exploratory

| # | Idea | Notes |
| :--- | :--- | :--- |
| P3-1 | Hybrid post-quantum key exchange for X25519 paths (contacts, dropboxes, rooms) | PRD mentions "hybrid PQC TLS". App-layer PQC would need a vetted library → explicit approval. |
| P3-2 | Desktop/mobile share-sheet apps | Wrap the web flow; key handling stays the same. |
| P3-3 | SSO / SAML / SCIM for Team plans | Enterprise ask. Must coexist with zero-knowledge key wrapping. |
| P3-4 | Data residency (EU/US buckets) | BYOS partly covers it; a managed regional option could be a paid tier. |
| P3-5 | Reproducible builds / signed bundle hashes | Lets security-minded users verify the JS served matches the published source (the main remaining trust gap in the threat model). |

---

## 6. Decisions & Open Questions

### Locked-in decisions (2026-11-29)
1. **Room key fragment policy (`P1-10`):** Keep `#roomKey` in the address bar on `/r/[id]` so guests can refresh and bookmark multi-day rooms; document this trade-off in `docs/03-THREAT-MODEL.md` during P1.
2. **Real-browser & DOM testing (`P1-1` / `P1-3`):** Approved `@playwright/test` as a `devDependency` for a focused real-browser smoke suite (to be added in P1). Skip adding a Vitest DOM environment (`jsdom`) for now.
3. **Production hosting stack (`P1-11`):** Target Docker standalone containers (web + worker) on Railway or Fly.io, managed Postgres, Cloudflare R2 (versioning disabled), and Resend/Postmark SMTP.
4. **Backups vs. ephemerality (`P1-15`):** Zero backups/versioning on R2 ciphertext blobs; 7-day rolling Postgres backups (metadata only, zero plaintext/keys), to be documented transparently in the Privacy Policy.
5. **Commit split (`P0-3`):** Ship as two separate commits — `fix:` for the Strict Mode scrubbing fixes, then `feat(m20c):` for the public pages, `AGENTS.md`, and `docs/DEVELOPMENT-LOG.md`.

### Remaining open questions
- `P2-6`: Which external integrations (Slack/Teams shortcut, browser extension, Zapier/n8n recipes) to prioritize post-launch?

---

## 7. Change Log

> Add a new row **at the top** for every change (code, docs, config, dependency, removal). Keep entries short; link backlog IDs.

| Date | Type | Change | Files | Backlog | Verified |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-11-29 | Feat | **M24A: Resumable Chunked Transfers & Recipient Experience Polish.** (1) Built zero-dependency chunk resilience primitives (`resilient-transfer.ts` with `TransferController` pause/resume/cancel + `offline`/`online` handling, jittered exponential backoff, `TransferTelemetryTracker` rolling speed/ETA/slow-network detection, `fetchChunkWithRetry`, `TransferProgressPanel.tsx`); (2) Upgraded `uploader.ts`, `useTransferSubmission.ts`/`SendTransferForm.tsx` (`/app/send` with `POST /api/transfers/[id]/resume` presigned URL refresh), and `usePublicDropboxUpload.ts`/`PublicDropboxUploader.tsx` (`/u/[id]` RAM-only `pendingDropboxResumeRef` + `"Retry remaining chunks"`) keeping all raw `MTK`/key material strictly in RAM (never `localStorage`/`IndexedDB`); (3) Added per-chunk backoff retry & OPFS telemetry to `opfs-decrypt.worker.ts`/`opfs-stream.ts` plus sequential RAM chunk checkpointing & `download_interrupted` (`"Retry remaining chunks"`) in `useRevealActions.ts` (`clearPendingDownload` scrubbing `payloadKey`, partial `decryptedParts`, key copies, and OPFS temp files on completion/`pagehide`/unmount); (4) Polished recipient UX across `/d/[id]` (`RevealStatusCard.tsx`, `RevealGateCard.tsx`, `RevealPayloadView.tsx`), `/u/[id]`, `/r/[id]` (`GuestRoomPortal.tsx`), and `PortalShell.tsx` with Option A strict zero-oracle unavailable bullets, clear missing-`#fragment` copy, zero-knowledge `RequestNewLinkHelper` (`recovery-message.ts`), and mobile CTA responsiveness (removed obsolete `src/app/d/[id]/.gitkeep`); (5) Added unit tests (`resilient-transfer.test.ts`, `recovery-message.test.ts`, `uploader.test.ts`) and Playwright spec `e2e/08-resilient-transfers-ux.spec.ts`. | `src/lib/transfers/*`, `src/workers/opfs-decrypt.worker.ts`, `src/components/shared/*`, `src/components/send/*`, `src/components/dropbox/*`, `src/components/reveal/*`, `src/components/rooms/GuestRoomPortal.tsx`, `src/components/branding/PortalShell.tsx`, `src/app/u/[id]/page.tsx`, `e2e/08-resilient-transfers-ux.spec.ts`, `docs/DEVELOPMENT-LOG.md` | P2-2 | ✅ full gate |
| 2026-11-29 | Feat | **M23: In-Browser Document Power Tools & Hardened Viewing.** (1) Built zero-dependency pure-TypeScript PDF-1.4 writer (`pdf-writer.ts`) with `stripJpegMetadataMarkers` (strips `APP1`–`APP15` EXIF/GPS/XMP/ICC and `COM` segments), zero `/Info` metadata, and exact byte-offset `xref` assembly + `MultiPageRedactionModal.tsx` wired into `MultiFileDropzone.tsx` (`/app/send` and `/u/[id]`) and `DocumentCaptureModal.tsx` (`Combine as single PDF`); (2) Added **Fence View** focus-curtain safe preview (`require_fence_view` via `migrations/0022_hardened_viewing_and_signature_stamps.sql` + `schema.sql`, sender switch in `SendSecurityPolicyCard.tsx`, Canvas 2D `FenceViewCanvas.tsx` + `fence-view.ts` with `blur`/`visibilitychange` privacy shield, pointer/touch tracking, and `ArrowUp`/`ArrowDown`/`PageUp`/`PageDown` navigation for images, text/secrets, and PDF overlays); (3) Added optional Canvas 2D draw/type visual signature stamps (`SignatureStampPad.tsx`, `signature-stamp.ts`) committed via `signature_sha256_hex` + `signature_mode` inside `gateward-attestation-v1`, encrypted zero-knowledge to `sender_public_key` via X25519 + HKDF (`gateward-v1-attestation-sig`) + AES-256-GCM (`attestation-signature.ts`) with hash-only fallback, sender RAM decryption + `.fill(0)`/`URL.revokeObjectURL` hygiene in `useTransferDetail.ts` / `TransferVerificationSections.tsx`, and printable single-page PDF verification certificates (`renderAttestationReceiptPdf`) for both recipients and senders; (4) Added 4 unit test suites, `e2e-verify.mjs` `[31/31]`, and `e2e/07-m23-document-tools.spec.ts`. | `migrations/0022_hardened_viewing_and_signature_stamps.sql`, `src/lib/db/schema.sql`, `src/lib/privacy/*`, `src/lib/crypto/attestation-signature.ts`, `src/lib/receipts/verify.ts`, `src/app/api/transfers/**`, `src/app/d/[id]/page.tsx`, `src/components/shared/*`, `src/components/send/*`, `src/components/reveal/*`, `src/components/dashboard/*`, `src/components/verify/ReceiptVerifierTab.tsx`, `scripts/e2e-verify.mjs`, `e2e/07-m23-document-tools.spec.ts`, `docs/*` | — | ✅ full gate |
| 2026-11-29 | Feat | **M22: Smarter Client Intake & Automated Chasing.** (1) Added per-slot plain-English `instructions`, `accepted_extensions` (max 12, normalized on insert via `normalizeAcceptedExtensions`), and `strict_extensions` (warning override vs strict block) across DB (`migrations/0021_smart_intake_auto_chase.sql`, `schema.sql`), Request Templates, sender builder, and `/u/[id]` client uploader (`format-hints.ts`); (2) Added zero-knowledge browser-only download `rename_pattern` (`{matter}`, `{slot}`, `{dropbox}`, `{date}`, `{index}`, `{orig}`) resolved strictly in browser RAM in `useDropboxDecryption.ts` / `DropboxDecryptedBundlePanel.tsx` with local toggle/override (`rename-pattern.ts`); (3) Added multi-checkpoint escalating Auto-Chase (`48h`, `24h`, `4h`; Free 1, Pro/Team 3) via `dropbox_reminder_schedules`, client-safe `reminders/constants.ts`, `PATCH /api/dropboxes/[id]/chase` (`pause`/`resume`/`cancel`), idempotent `FOR UPDATE` worker handling with structural progress counts only (`"X of Y requested items remaining"`, zero PII/slot labels/filenames), **Guardrail 1** (15m minimum lead-time check rejecting short-TTL impossible checkpoints), and **Guardrail 2** (`resume` suppresses overdue schedules + `cancel` & fulfillment immediately scrub `reminder_email`). Fixed `dropboxes_reminder_offset_hours_check` constraint to permit `(48, 24, 6, 4)` and added unit tests, `e2e-verify.mjs` `[30/30]`, and `e2e/06-smart-intake.spec.ts`. | `migrations/0021_smart_intake_auto_chase.sql`, `src/lib/db/schema.sql`, `src/lib/dropboxes/*`, `src/lib/reminders/*`, `src/lib/entitlements/*`, `src/lib/email/templates.ts`, `src/lib/jobs/handlers.ts`, `src/lib/audit/governance.ts`, `src/lib/security/rate-limit.ts`, `src/app/api/dropboxes/**`, `src/components/dropbox/*`, `scripts/e2e-verify.mjs`, `e2e/06-smart-intake.spec.ts`, `docs/05-DATABASE-API.md`, `docs/DEVELOPMENT-LOG.md` | — | ✅ full gate |
| 2026-11-29 | Docs | **M21C: Documentation & README Sync.** Replaced `README.md` placeholder with local Docker setup, `.env.example` guide, scripts, verification gate, and repo layout; updated `docs/06-SITEMAP-UI.md` to Crisp Light tokens and all 43 routes; updated `docs/01-PRD.md` to v1.x shipped scope; expanded `docs/03-THREAT-MODEL.md` with newer surfaces and the locked `P1-10` `#roomKey` policy/trade-offs; synced `docs/04-ARCHITECTURE.md` and `docs/05-DATABASE-API.md` with `migrations/0001`–`0020`, 41 tables, `scripts/worker.mjs`, 120 API routes, 31 rate limits, and `docs/PROTOCOL.md` links. | `README.md`, `docs/01-PRD.md`, `docs/03-THREAT-MODEL.md`, `docs/04-ARCHITECTURE.md`, `docs/05-DATABASE-API.md`, `docs/06-SITEMAP-UI.md`, `docs/DEVELOPMENT-LOG.md` | P1-5, P1-6, P1-7, P1-8, P1-9, P1-10 | ✅ lint + test |
| 2026-11-29 | Refactor | **M21B (Batch 2): Final monolith component decomposition.** Pure structural refactor of `DropboxesConsole.tsx` (`useDropboxesWorkspace`, `DropboxUnlockKeysCard`, `ChecklistReplacementModal`), `SendTransferForm.tsx` (`useSendFormState`, `SendContextSelectors`), `TransferDetailDrawer.tsx` (`useTransferDetail`, `TransferPrivateLabelSection`, `TransferVerificationSections`, `TransferAuditTimelineSection`), `PublicDropboxUploader.tsx` (`usePublicDropboxUpload`, `PublicDropboxDeliveredCard`, `PublicDropboxChecklistSection`), and `RevealTransferClient.tsx` (`types.ts`, `useRevealActions`, `RevealStatusCard`; Strict Mode `consumeFragmentKey`/`pagehide`/unmount lifecycle effects kept directly in `RevealTransferClient.tsx`). Preserved all exported component names, prop interfaces, `.fill(0)` buffer zeroization paths, `blob:`/`OPFS` cleanup, and CSP guardrails. | `src/components/dropbox/*`, `src/components/send/*`, `src/components/dashboard/*`, `src/components/reveal/*`, `docs/DEVELOPMENT-LOG.md` | P1-4 | ✅ full gate |
| 2026-11-29 | Refactor | **M21B (Batch 1): Monolith component decomposition.** Pure structural refactor of `BulkDispatchTab.tsx` (`useBulkDispatch`, `BulkTransferConfigSection`, `BulkDropboxConfigSection`), `TeamConsole.tsx` (`useTeamWorkspace`, `PendingInvitesCard`, `CreateOrgCard`, `OrgMembersTab`), `AuditLogConsole.tsx` (`types.ts`, `useAuditWorkspace`, `TransferAuditTab`, `GovernanceAuditTab`, `ReceiptsTab`), and `AccountSecurityPanel.tsx` (`useActiveSessions`, `ActiveSessionsCard`, `useKeyRotationActions`, `PasswordRecoveryCards`, `IdentityKeyVersionCard`). Preserved all exported component names, prop/type signatures, buffer zeroization paths (`.fill(0)`), and CSP/Strict Mode guardrails. | `src/components/send/bulk/*`, `src/components/team/*`, `src/components/audit/*`, `src/components/settings/*` | P1-4 | ✅ full gate |
| 2026-11-29 | Test / Fix | **M21A: Real-Browser Playwright Smoke Suite & 2 smoke-test bug fixes.** Installed `@playwright/test`, configured `playwright.config.ts` (`reuseExistingServer` gated on `PW_REUSE_SERVER=1`) and `scripts/run-playwright-dev.mjs`, added strict-CSP/console-error fixtures (`e2e/fixtures.ts`), and implemented 5 real-browser flows (`01-signup-recovery`, `02-send-reveal`, `03-dropbox-upload`, `04-exchange-room`, `05-password-reset`). Fixed two bugs surfaced by the first browser run: (1) `POST /api/rooms` now defaults omitted `max_items` to `min(DEFAULT_ROOM_MAX_ITEMS, limits.maxRoomItems)` before `checkRoomCreateEntitlement` so Free-tier room creation succeeds; (2) `csp.ts`/`proxy.ts` skip `upgrade-insecure-requests` & HSTS only when `isDevLoopbackStorageAllowed()` is true so `next start` can reach local HTTP MinIO (`http://localhost:9000`). | `playwright.config.ts`, `scripts/run-playwright-dev.mjs`, `e2e/*`, `package.json`, `eslint.config.mjs`, `.gitignore`, `src/lib/rooms/validation.ts`, `src/app/api/rooms/route.ts`, `src/lib/security/csp.ts`, `src/proxy.ts`, `src/lib/security/__tests__/security-audit.test.ts` | P1-1 | ✅ full gate |
| 2026-11-29 | Verify | Ran full verification gate after P0-1 & P0-4 changes and M20C copy check: `typecheck` (0 errors), `lint` (0 errors/warnings), `npm test` (61 files / 230 tests), `npm run build` (clean), and `npm run test:e2e` (29/29 passing). | — | P0-2, P0-3 | ✅ full gate |
| 2026-11-29 | Docs | Locked in the 5 Section 6 decisions (`P1-10`, `P1-1`/`P1-3`, `P1-11`, `P1-15`, `P0-3`), audited M20C copy (zero "unhackable" claims; all HIPAA/PHI references are explicit prohibitions), and updated P0/P1 statuses. | `docs/DEVELOPMENT-LOG.md` | P0-3, P1-1, P1-3, P1-10, P1-11, P1-15 | n/a |
| 2026-11-29 | Security / Test | Added static guardrail in `security-audit.test.ts` banning raw `history.replaceState(` calls outside `fragment-key-cache.ts`, plus 3 `consumeUrlToken` Strict Mode / eviction regression tests. | `src/lib/security/__tests__/security-audit.test.ts`, `src/lib/security/__tests__/fragment-key-cache.test.ts` | P0-1, P0-4 | ✅ full gate |
| 2026-11-29 | Fix | **Strict Mode auth token scrubbing fix (`P0-1`, `P0-4`).** Added `consumeUrlToken` to `fragment-key-cache.ts` (reads `#fragment` or `?token=`, caches in RAM before scrubbing to `cleanPath`, preserves `history.state`, evicts on `pagehide` / clean unmount). Fixed `ResetPasswordForm.tsx` and migrated `VerifyEmailForm.tsx` onto the same helper. | `src/lib/security/fragment-key-cache.ts`, `src/components/auth/ResetPasswordForm.tsx`, `src/components/auth/VerifyEmailForm.tsx` | P0-1, P0-4 | ✅ full gate |
| 2026-11-29 | Docs | Created this development log and next-steps backlog (brainstorm only, no code changes). | `docs/DEVELOPMENT-LOG.md` | — | n/a |
| 2026-11-29 | Fix | **Strict Mode `#fragment` bug on `/d/[id]`.** Mount #1 was scrubbing the hash, so mount #2 showed "Incomplete link". Added a module-level `Map` cache keyed by scope (`transfer:<id>`); the key is stored before `history.replaceState`, cleared synchronously on `pagehide` and deferred-cleared on a real unmount. Removed the `hasInitializedRef` guard so the key is re-decoded on remount (also fixes the MTK being zeroed by the simulated unmount). `replaceState` now keeps `history.state` instead of `null`. | `src/lib/security/fragment-key-cache.ts` (new), `src/components/reveal/RevealTransferClient.tsx` | P0-2, P0-4 | ✅ full gate |
| 2026-11-29 | Test | Added 5 unit tests simulating Strict Mode double-mount, real unmount, `pagehide`, scope isolation, and the no-hash case. | `src/lib/security/__tests__/fragment-key-cache.test.ts` (new) | P0-2 | ✅ |
| 2026-11-29 | Review | Checked `GuestRoomPortal.tsx` (`/r/[id]`): doesn't scrub the hash and already skips the first Strict Mode run, so it's not affected. Checked `src/proxy.ts` and `src/app/d/[id]/page.tsx`: no redirects. | — | P1-10 | n/a |
| (pre-log) | Milestones | M2 → M20B shipped (see `git log`). M20C public pages in progress, uncommitted. | — | P0-3 | — |
