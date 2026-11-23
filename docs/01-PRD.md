# Gateward — Product Requirements Document (PRD)

- **Product:** Gateward (`gateward.dev`)
- **Publisher:** Pineforge Digital LLC (endorsed subtly in footer/credits only)
- **Target Release:** v1.0 (12-month roadmap)
- **Status:** Draft v1

---

## 1. Executive Summary & Positioning

Gateward is a standalone, zero-knowledge encrypted transfer platform for sharing passwords, API keys, credentials, and sensitive files. 

- **Core Philosophy:** Gateward is an **ephemeral armored truck**, not a bank vault. Users store long-term credentials in a password manager (e.g., Bitwarden, 1Password) and use Gateward to hand off sensitive data to clients, coworkers, or contractors with zero signup friction and guaranteed self-destruction.
- **Key Differentiator:** Bridges the gap between consumer zero-knowledge drop tools and legacy B2B client portals by combining **true client-side encryption** and **accountless recipient access** with **B2B workflows** (inbound file-request dropboxes, sender kill switches, tamper-evident audit logs, and custom portal branding).

---

## 2. Target Personas

1. **Authenticated Sender (B2B / Technical User):** Web agencies, CPA/bookkeeping firms, software developers, and IT teams who regularly send credentials, `.env` files, or financial documents—and need to request sensitive files back from clients without forcing them to create accounts.
2. **Accountless Recipient (External Client / Contractor):** Non-technical or time-strapped recipients who need to view a password or upload a document in under 30 seconds without registering, installing software, or remembering a portal password.

---

## 3. Core Functional Requirements (v1.0)

### 3.1 Outbound Accountless Magic Links (Core Flow)
- **Payload Types:** Plaintext secrets (passwords, notes, API keys) and arbitrary files (multi-gigabyte support via chunked browser streaming).
- **Zero-Friction Access:** Recipients open `gateward.dev/d/<id>#<key>` and decrypt in-browser with no account required.
- **Expiration & Auto-Deletion Rules:**
  - **Default TTL:** **24 hours** from creation.
  - **Custom TTL Options:** **Burn After Viewing** (1 reveal), **1 hour**, **24 hours**, **3 days**, or **7 days (hard maximum)**.
  - **Hard Ceiling:** Even "Burn After Viewing" payloads expire and are hard-deleted at **7 days** if never opened.
- **Bot-Proof Reveal Screen:** Navigating to `GET /d/[id]` only renders a neutral landing page. Fetching encrypted payloads and incrementing burn/download counters must only occur after an explicit human-triggered `POST` action ("Reveal Secret" / "Download & Decrypt"). This prevents Slack, iMessage, Discord, and email security scanners from prematurely burning secrets.
- **Optional 2-Factor PIN / Passphrase:** Senders may attach an optional out-of-band PIN/passphrase to a transfer, protected by strict server-side rate limiting and lockout after failed attempts.

### 3.2 Sender Dashboard & Kill Switch
- **Live Transfer Management:** Authenticated senders view all active and recent transfers with clear status badges: `Pending`, `Active`, `Viewed`, `Expired`, `Burned`.
- **Manual Kill Switch:** Senders can click **Revoke / Burn Now** on any active transfer to immediately purge its encrypted chunks from storage and invalidate the link before its timer expires.

### 3.3 Inbound Encrypted Dropboxes ("Request a File")
- **Zero-Friction Client Uploads:** Authenticated senders generate a unique upload link (`gateward.dev/u/<id>`) with an optional expiration date and max file size.
- **Client-Side Asymmetric Encryption:** Clients drag and drop files in the browser without creating an account. The browser encrypts the files directly to the sender's public key so neither the server nor anyone else can read them.
- **Auto-Expiration:** Uploaded client payloads inherit the same ephemeral lifecycle (default 24 hours, configurable up to 7 days max) once delivered.

### 3.4 Verified Contacts (Account-to-Account)
- **Persistent Trust Channels:** Recurring users can pair accounts via X25519 public key exchange to establish a verified contact relationship.
- **Direct Encrypted Drops:** Senders can drop encrypted secrets or files directly into a verified contact's Gateward inbox without manually copying `#key` links.
- **Separation of Lifecycle:** The *contact connection* persists until revoked, while every individual *payload* sent through it still auto-expires on schedule.

### 3.5 Authentication & Zero-Knowledge Account Recovery
- **Passkey-First Login:** Support WebAuthn Passkeys alongside standard email/password authentication.
- **Optional WebAuthn PRF Enhancement:** Support WebAuthn PRF key derivation where available to unlock client-side account keys seamlessly, treated strictly as an enhancement rather than a hard dependency.
- **Mandatory Recovery Key:** Because the server cannot reset encrypted private keys, every user creating an account with asymmetric keys (Dropboxes / Verified Contacts) must download and confirm a Recovery Key during onboarding.

### 3.6 B2B Controls & Branding
- **Tamper-Evident Audit Logs:** Record transfer creation, reveal/download events, failed PIN attempts, and expiration/burn timestamps. Store **salted IP hashes only** (never raw IP addresses).
- **Branded Handoff Portals:** Allow senders to configure a custom organization logo and accent color displayed on their outbound (`/d/[id]`) and inbound (`/u/[id]`) client pages.

---

## 4. Strict Non-Goals (Out of Scope for v1.0)

To keep Gateward focused, auditable, and legally safe, the following are explicitly **excluded** from v1.0:
- **No Password Manager / Vault:** Users cannot save, organize, or autofill persistent passwords in Gateward.
- **No Permanent Cloud Storage:** No file or secret may live on Gateward servers beyond the 7-day maximum TTL.
- **No HIPAA / PHI Compliance:** Gateward will not market to healthcare providers or sign Business Associate Agreements (BAAs) in v1.0; uploading Protected Health Information (PHI) will be explicitly prohibited in the Terms of Service.
- **No Mandatory Recipient Accounts:** Recipients must never be forced to sign up to receive a magic link or upload to an inbound dropbox.

---

## 5. Non-Functional Requirements

- **Zero-Knowledge Boundary:** Plaintext data, original filenames, MIME types, and decryption keys must never reach Gateward servers. All cryptographic operations use the native browser **Web Crypto API**.
- **Memory Safety & Streaming:** Large files must be encrypted and decrypted in fixed chunks (5 MB) so multi-gigabyte transfers do not crash browser tabs.
- **Abuse & Orphan Prevention:** Unfinished uploads (e.g., closed browser tabs) must be automatically purged via scheduled background cleanup jobs and short-lived presigned URLs.
- **XSS & Supply Chain Hardening:** Enforce strict Content Security Policy (CSP) headers, HTTPS/HSTS, and minimal third-party frontend dependencies.
- **Legal & Copy Discipline:** Operate under Pineforge Digital LLC with a clickwrap Terms of Service (liability cap, "as-is" disclaimer, Acceptable Use Policy). Marketing copy must accurately describe technical controls (e.g., *"Client-side AES-256-GCM encryption"*) and never claim *"100% unhackable."*

---

## 6. Release Roadmap Summary

- **Q1 (Months 1–3):** Local Docker stack (Postgres + MinIO), Web Crypto chunked AES-256-GCM engine, Accountless Magic Links, 24h default + custom 1h–7d / Burn-After-Viewing timers, bot-proof Reveal page.
- **Q2 (Months 4–6):** User accounts, Passkeys + Recovery Key flow, Sender Dashboard with Kill Switch, Audit Logs, Inbound Encrypted Dropboxes.
- **Q3 (Months 7–9):** X25519 Verified Contacts, optional 2FA PINs with lockout, Branded Portals.
- **Q4 (Months 10–12):** Threat model audit, automated E2E crypto test suite, legal/ToS review, production deployment to `gateward.dev` (Cloudflare R2 + managed Postgres + hybrid PQC TLS).