# Gateward — Product Requirements Document (PRD)

- **Product:** Gateward (`gateward.dev`)
- **Publisher:** Pineforge Digital LLC (subtle footer & legal attribution only)
- **Version:** v1.x (Shipped Feature Baseline & Remaining v1.0 Public Launch Scope)
- **Wire Protocol Source of Truth:** [`docs/PROTOCOL.md`](PROTOCOL.md)

---

## 1. Executive Summary & Positioning

Gateward is a standalone, zero-knowledge encrypted file transfer, secret handoff, inbound client dropbox, and ephemeral exchange room platform.

- **Core Philosophy:** Gateward is an **ephemeral armored truck**, not a password manager or permanent cloud drive. Users keep long-term secrets in a password manager and use Gateward to exchange credentials, sensitive files, and client documents with zero recipient signup friction and guaranteed self-destruction.
- **Key Differentiator:** Combines true browser-only Web Crypto encryption and **accountless** external access with B2B client-intake workflows: structured document checklists, encrypted client matters, M-of-N Shamir quorum approvals, tamper-evident hash-chained audit logs, Ed25519 signed delivery/shredding receipts, and organization BYOS storage.

---

## 2. Target Personas

1. **Authenticated Sender & Team Operator:** Accounting/CPA practices, legal/advisory firms, creative agencies, and IT/security teams who regularly deliver secrets and collect sensitive documents from external clients without forcing clients to manage accounts.
2. **Accountless Recipient & Guest:** External clients, contractors, or partners who reveal a transfer (`/d/[id]`), upload documents (`/u/[id]`), or collaborate inside a temporary exchange room (`/r/[id]`) directly in their browser with zero registration.
3. **Team Admin & Compliance Reviewer:** Organization owners and admins enforcing security policies, managing RBAC rosters and BYOS buckets, reviewing intake checklist slots, verifying `/verify` receipts, and exporting Auditor Compliance Packs.

---

## 3. Shipped v1.x Functional Capabilities

### 3.1 Outbound Encrypted Transfers & Bundles (`/app/send` & `/d/[id]`)
- **Secrets & Multi-File Bundles:** Text secrets (`v1`) and single or bundled files (`v2`, up to 50 files per bundle) encrypted in 5 MiB `AES-256-GCM` chunks strictly in browser RAM, with OPFS Web Worker streaming for large downloads.
- **Delivery Channels:**
  - **Accountless Magic Links (`/d/[id]#<MTK>`):** Key stays strictly in the URL `#fragment`; `consumeFragmentKey` preserves it in RAM across React Strict Mode remounts while scrubbing the address bar.
  - **Split-Key Email Delivery:** Splits keying material between `#<KeyA>` and server-held `KeyB`, gated by a 6-digit single-use OTP emailed to the recipient (`POST /otp/request`), plus an undo-send grace window before email dispatch.
  - **Verified Contact Drops:** Direct X25519-wrapped drops to paired Gateward accounts.
- **Lifecycle & Access Controls:**
  - Default **24h** TTL; configurable **Burn After Viewing** (1 reveal, up to plan ceiling unopened) or **1h to 7d (Free) / 30d (Pro & Team)** hard maximum.
  - **Bot-Proof Reveal Gate:** `GET /d/[id]` serves only a neutral landing screen; payload fetch and burn-counter updates happen only on explicit human-triggered `POST /reveal`.
  - **Download Budgets (`1–25`), Embargoed Release (`available_at`), Optional 2FA PIN (PBKDF2-600k split-key + 5-strike auto-burn), Watermarked RAM Previews, Chained Client Attestations (1–5 steps), Encrypted Recipient Acknowledgements, and KEK-Encrypted Private Labels.**

### 3.2 Inbound Encrypted Dropboxes & Smart Intake (`/app/dropboxes` & `/u/[id]`)
- **Accountless Upload Portals:** Clients encrypt files in-browser directly to the sender's (or active team members') X25519 public key(s).
- **Smart Client Intake:** Optional structured intake questions (`intake_schema_json`) encrypted inside transfer metadata plus named **Document Checklist Slots** (`dropbox_checklist_slots`) with staff **Approve** / **Request Replacement** (with guidance notes) workflow.
- **Mobile Capture & QR Handoff:** Browser camera page capture (`DocumentCaptureModal`) and slot-deep-linked QR codes (`PhoneScanQrModal`).
- **M-of-N Shamir Quorum Dropboxes:** Team dropboxes with threshold `2 <= M <= N <= 10` split `MTK` via `GF(256)` Shamir secret sharing; active members conduct zero-knowledge peer approval ceremonies to reconstruct `MTK` in browser RAM.
- **Branded Firm Portals (`/p/[slug]`):** Organizations can publish `listed_on_portal` dropboxes on a branded public directory page.

### 3.3 Bi-Directional Client Exchange Rooms (`/app/rooms` & `/r/[id]`)
- Multi-day temporary workspaces (up to 7 days Free / 30 days Pro & Team max) where hosts and accountless guests exchange encrypted notes and chunked files under a shared `roomKey` (kept in `#<roomKey>` for bookmarkable/refreshable guest access per `P1-10`).
- Protected by Knowledge-of-Key `access_verifier`, optional 2FA PIN with 5-strike auto-burn, 30-minute stateless `X-Gateward-Room-Token`, host/team X25519 vault envelopes, and one-click burn + Ed25519 room shredding receipts.

### 3.4 Client Matters, Templates & Bulk Dispatch
- **Zero-Knowledge Client Matters (`/app/matters`):** Client-encrypted matter metadata folders linking outbound transfers, dropboxes, rooms, and batches, with one-click cascade **Close & Burn**.
- **Reusable Request Templates:** Pre-configured send and dropbox defaults (TTL, PIN, burn, attestation, watermark, intake prompts, checklist slots) automatically clamped against active Org Security Policies.
- **Bulk Dispatch (`dispatch_batches`):** CSV-driven batch creation of up to 5–50 isolated transfers or dropbox invites (per plan tier) with unique keys per recipient and one-click batch revocation.

### 3.5 Browser-Local Privacy Tools
- **PII & Secret Preflight Scanner:** Best-effort local linear-time scanner (`MAX_PII_SCAN_BYTES = 256 KiB`) flagging PEM private keys, API tokens, SSNs, payment card numbers, and ABA routing numbers before upload, with one-click text masking or security hardening.
- **Local Image Redaction & EXIF/GPS Stripping:** Canvas 2D redaction tool (`toBlob()` flattening destroys underlying pixels and strips EXIF/GPS metadata on PNG, JPEG, and WebP images prior to encryption).

### 3.6 Identity, Security Governance, Developer Platform & CLI
- **Auth & Key Lifecycle:** WebAuthn Passkeys + optional PRF biometric vault unlock, PBKDF2-600k split-key password auth, mandatory 256-bit Base32 Recovery Key (`GW-XXXX-...`), versioned X25519 key rotation (`user_keys`), active session revocation, password reset, email change verification, and self-service account deletion.
- **Organizations & Governance:** RBAC (`owner`, `admin`, `member`), Org Security Policies (`require_pin`, `require_split_key_email`, `force_burn_after_view`, `enforce_watermark_preview`, `max_ttl_seconds`, `allowed_recipient_domains`), **BYOS S3/R2 storage**, DNS-verified **Custom Domains**, SHA-256 **Transfer & Governance Hash Chains**, Ed25519 **Shredding Receipts**, **Auditor Compliance Packs**, and **Offline `/verify` Inspector**.
- **Developer Platform & CLI:** Scoped `gw_live_` API keys, HMAC-SHA-256 signed webhooks with SSRF protection, official Node.js CLI (`bin/gateward.mjs`), and expiry reminder emails (`reminder_offset_hours` 6h/24h).

---

## 4. Plan Tier Entitlements (`src/lib/entitlements/plans.ts`)

| Capability | Free (`\$0`) | Pro (`\$12/mo` · `\$10/mo` annual) | Team (`\$29/mo` for 3 seats + `\$9`/extra seat) |
| :--- | :--- | :--- | :--- |
| Max transfer size | `100 MB` | `2 GB` | `5 GB` |
| Max active transfers / File Requests / Client Rooms / Client Folders / templates | `5` / `2` / `2` / `3` / `3` | Unlimited | Unlimited |
| Max TTL | `7 days` | `30 days` | `30 days` |
| Max files per bundle / room items / bulk recipients | `5` / `25` / `5` | `50` / `100` / `25` | `50` / `100` / `50` |
| Custom branding & audit exports | No | Yes | Yes |
| Team seats included | `1` | `1` | `3` (`+\$9`/extra seat) |

---

## 5. Strict Non-Goals (Permanent Product Boundaries)

- **No Password Manager / Persistent Vault:** Gateward never stores or autofills long-term passwords; all payloads expire on or before 7 days (Free) or 30 days (Pro & Team).
- **No Permanent Cloud Storage:** Ciphertext blobs and room/transfer records are never backed up or versioned and are purged on expiration or manual burn.
- **No HIPAA / PHI Compliance:** Gateward does not sign BAAs or support healthcare PHI workflows; PHI is explicitly prohibited in the Terms of Service.
- **No Mandatory Recipient Accounts:** External recipients, dropbox uploaders, and exchange room guests must never be required to create an account.
- **No Unverified Security Claims:** Public copy describes concrete cryptographic controls accurately and never claims *"100% unhackable."*

---

## 6. Remaining v1.0 Public Launch Scope

Core product engineering (M2–M21) is implemented and verified. Remaining pre-launch items tracked in [`docs/DEVELOPMENT-LOG.md`](DEVELOPMENT-LOG.md) are operational and governance readiness tasks:
- CI parity (`db:migrate` idempotency + full E2E suite in GitHub Actions)
- Production deployment runbook (Docker standalone web + worker, managed Postgres, R2 without versioning, Resend HTTPS API primary with SMTP fallback)
- Production environment startup hardening checks & secret rotation runbooks
- Observability alerting, rate-limit load testing, independent security review, and legal review.
