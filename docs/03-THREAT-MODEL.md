# Gateward — Security & Threat Model

- **Document:** `03-THREAT-MODEL.md`
- **Version:** 1.0
- **Scope:** Trust boundaries, adversary profiles, attack vectors, required HTTP security headers, and explicit out-of-scope threats.

---

## 1. Core Assets & Trust Boundaries

### Protected Assets
1. **Plaintext Payloads & Metadata:** User passwords, API keys, files, original filenames, and MIME types.
2. **Cryptographic Keys:** Master Transfer Keys (`MTK`), user X25519 private keys, and Recovery Keys.
3. **Platform Integrity:** The JavaScript bundle served from `gateward.dev` (if compromised, zero-knowledge guarantees collapse).
4. **Storage & Compute Quotas:** MinIO/R2 object storage capacity and API availability.

### Trust Boundaries
- **Trusted Zone (Client Browser):** Plaintext data and raw cryptographic keys exist *only* in browser RAM.
- **Untrusted / Blind Zone (Gateward Server, Postgres, MinIO/R2):** Treated as "honest-but-curious" or potentially compromised. Must never receive plaintext payloads, filenames, or decryption keys.

---

## 2. Attack Vectors & Technical Defenses

| Threat / Attack Vector | Impact | Primary Technical Defense |
| :--- | :--- | :--- |
| **Database or Storage Dump** | Attacker steals Postgres rows and MinIO/R2 buckets. | All payloads and metadata are client-side AES-256-GCM encrypted. `#fragment` keys never reach the server; user private keys are client-side wrapped. Ciphertext is mathematically useless without keys. |
| **XSS / Malicious JS Injection** | **Critical.** Attacker steals plaintext or `#key` inside the browser before encryption/after decryption. | Strict per-request **nonce-based CSP** (`'strict-dynamic'`) on all app/transfer routes, zero `dangerouslySetInnerHTML`, minimal third-party dependencies, and strict `connect-src` allowlisting (blocks exfiltration to unknown domains). |
| **Link-Preview Bots (Slack, iMessage, Email Scanners)** | Automated `GET` crawlers trigger "Burn After Viewing" before the human recipient opens the link. | `GET /d/[id]` serves only a neutral landing page. Ciphertext fetching and burn-counter increments happen exclusively on an explicit user-triggered `POST` ("Reveal / Decrypt"). |
| **PIN / Passphrase Brute Force** | Attacker guesses a weak 6-digit PIN to unlock a transfer. | Split-key PBKDF2 (600k iterations) + server-side Argon2id verification + strict IP/transfer rate limiting + **hard auto-burn after 5 failed attempts**. |
| **Chunk Reordering or Truncation** | Compromised server swaps encrypted chunks or drops the final chunk to corrupt output. | Every chunk's AES-256-GCM Additional Authenticated Data (AAD) binds `transfer_uuid`, `chunkIndex`, and `isLastChunk`. Tampering throws a Web Crypto `OperationError`. |
| **Storage Exhaustion & Orphaned Chunks** | Abusive users upload gigabytes of junk or close tabs mid-upload, leaving orphaned blobs. | Short-lived S3 presigned `PUT` URLs (5–15 min TTL), strict per-transfer/per-account size quotas, and a scheduled background reaper job that purges `pending` transfers older than 1 hour and all `expired`/`burned` blobs. |
| **URL `#fragment` Leakage** | Decryption key leaks via browser Referer headers or server access logs. | Enforce `Referrer-Policy: no-referrer` globally; strip `#fragment` from `window.location` via `history.replaceState` immediately after reading `MTK` into RAM. |
| **Clickjacking / UI Redressing** | Attacker embeds `/d/[id]` in a hidden `<iframe>` to trick users into clicking "Reveal." | Enforce `frame-ancestors 'none'` in CSP and `X-Frame-Options: DENY`. |
| **MITM Key Substitution (Verified Contacts)** | Compromised server swaps a contact's X25519 public key to intercept future drops. | Display human-readable SHA-256 **Key Fingerprints** so recurring contacts can verify public keys out-of-band. |
| **Supply Chain / Account Takeover** | Attacker compromises GitHub, Namecheap, Cloudflare, or Vercel to deploy backdoored code. | Hardware/Passkey 2FA on all infrastructure accounts, protected `main` branch with linear history, Dependabot/lockfile pinning, and automated CI builds. |

---

## 3. Required HTTP Security Headers

Every response from `gateward.dev` must enforce hardened security headers. In Next.js (App Router), generate a fresh cryptographic nonce per request in `proxy.ts` (formerly `middleware.ts`) for dynamic routes (`/app/*`, `/d/*`, `/u/*`) so `'strict-dynamic'` can protect the framework's runtime chunks without allowing `'unsafe-inline'`.

### Target Production Headers
- **`Content-Security-Policy`:**
  ```text
  default-src 'none';
  script-src 'nonce-{RANDOM_NONCE}' 'strict-dynamic';
  style-src 'self' 'nonce-{RANDOM_NONCE}';
  img-src 'self' blob: data:;
  font-src 'self';
  connect-src 'self' [https://files.gateward.dev](https://files.gateward.dev);
  frame-ancestors 'none';
  base-uri 'none';
  form-action 'self';
  upgrade-insecure-requests;