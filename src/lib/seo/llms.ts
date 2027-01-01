function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

/**
 * Generates concise llmstxt.org-formatted summary for AI assistants and crawlers.
 */
export function buildLlmsTxt(origin: string): string {
  const base = normalizeOrigin(origin);
  return `# Gateward

> Standalone zero-knowledge encrypted file transfer, client document request, and temporary Client Room platform by Pineforge Digital LLC. Everything is encrypted in the browser with native Web Crypto (AES-256-GCM) before upload and auto-deletes on schedule.

## Product Boundaries

- Gateward is an ephemeral armored truck for temporary sensitive handoffs, NOT a password manager or permanent cloud archive.
- Payloads always auto-expire (default 24 hours; configurable Burn After Viewing, or 1 hour up to 7 days on Free / 30 days on Pro and Team).
- Recipients and upload/room guests never need an account or password to view or upload files.
- Gateward is not marketed or certified for HIPAA medical-record workflows.

## Core Pages

- [Home](${base}/): Overview of private file transfers, File Requests, and Client Rooms
- [How Gateward Works](${base}/how-it-works): 3-step encryption lifecycle and transparency breakdown
- [Pricing](${base}/pricing): Free Open Beta access and Free, Pro, and Team plan limits
- [Security & Threat Model](${base}/security): Technical Web Crypto architecture, CSP headers, and boundaries
- [Verification Tools](${base}/verify): Interactive browser-only AES-256-GCM, Shamir, Ed25519, and audit chain inspector
- [Full LLM Reference](${base}/llms-full.txt): Expanded factual summary of Gateward features, cryptography, and APIs

## Products

- [Send Files & Secrets](${base}/product/send): Magic links, 6-digit email verification, bulk dispatch, redaction, and watermarking
- [File Requests](${base}/product/dropboxes): Branded upload checklists, phone camera scanning, custom domains, and Team Approval
- [Client Rooms](${base}/product/rooms): Temporary two-way encrypted rooms with optional passcodes and deletion certificates
- [Client Folders](${base}/product/matters): Encrypted folders, reusable templates, org security policies, and compliance packs

## Solutions & Comparisons

- [Solutions Overview](${base}/solutions): Industry workflows for client-facing teams
- [CPA, Tax & Bookkeeping Firms](${base}/solutions/accounting): Tax intake checklists and bulk seasonal dispatch
- [Law Firms & Legal Operations](${base}/solutions/legal): Confidential folders, sequential sign-off receipts, and closing rooms
- [Dev Agencies, MSPs & Consultants](${base}/solutions/agencies): Credential delivery and CLI automation
- [IT & Security Teams](${base}/solutions/it-security): Org policies, BYOS S3/R2 storage, and offline auditor packs
- [Compare Gateward](${base}/compare): Overview vs. email, cloud drives, and legacy portals
- [Gateward vs. Email Attachments](${base}/compare/email): Why attachments linger and how auto-deleting links compare
- [Gateward vs. Google Drive & Dropbox](${base}/compare/cloud-drives): Ephemeral handoffs vs. long-term storage
- [Gateward vs. Traditional Client Portals](${base}/compare/client-portals): Accountless checklists vs. password-gated portals

## Docs, Support & Trust

- [Developer Docs](${base}/docs): Scoped API keys, HMAC webhooks, zero-knowledge CLI, BYOS storage, and Ed25519 receipts
- [Help Center](${base}/help): Step-by-step guides for senders and clients
- [System Status](${base}/status): Live operational health and maintenance notices
- [Changelog](${base}/changelog): Shipped product updates
- [About](${base}/about): Built by Pineforge Digital LLC
- [Contact](${base}/contact): Team inquiries, support, security, and abuse routing
- [Report Abuse](${base}/report): Metadata-only abuse reporting without exposing keys
- [Terms of Service](${base}/legal/terms): Platform terms
- [Privacy Policy](${base}/legal/privacy): Minimal metadata & zero-knowledge privacy notice
- [Acceptable Use Policy](${base}/legal/acceptable-use): Security and acceptable use rules
- [Data Processing Addendum](${base}/legal/dpa): B2B Controller/Processor terms
- [Refund Policy](${base}/legal/refunds): Cancellation and billing terms
`;
}

/**
 * Generates expanded factual reference (`/llms-full.txt`) for AI assistants.
 */
export function buildLlmsFullTxt(origin: string): string {
  const base = normalizeOrigin(origin);
  return `# Gateward — Complete Public Reference

Publisher: Pineforge Digital LLC
Website: ${base}
Summary: Zero-knowledge, browser-encrypted ephemeral file transfer, client document request (File Requests / Dropboxes), and temporary two-way Client Room platform.

## Product Scope & Boundaries

- **What Gateward is:** A standalone platform for short-lived, confidential exchanges between professionals/teams and external clients who should not have to create accounts.
- **What Gateward is NOT:** Not a password manager, not a permanent cloud file archive, and not HIPAA-certified for medical-record workflows.
- **Expiration invariant:** Every transfer, File Request, and Client Room automatically expires (default 24 hours; configurable Burn After Viewing, or 1 hour up to 7 days on Free and 30 days on Pro/Team).

## Zero-Knowledge Architecture & Cryptography

- **Browser-side encryption only:** All encryption, decryption, metadata wrapping, and redaction execute locally via the native Web Crypto API (\`crypto.subtle\`). No plaintext files, filenames, secrets, matter titles, or decryption keys are ever sent to Gateward servers.
- **Chunked AEAD:** Files and secrets are encrypted in fixed 5 MiB AES-256-GCM chunks with unique 96-bit IVs and chunk-bound Additional Authenticated Data (transfer UUID, chunk index, final-chunk flag).
- **Subkeys & optional PIN:** HKDF-SHA-256 derives isolated keys for metadata and payload chunks. Optional access PINs mix a 600,000-iteration PBKDF2 secret into key derivation, with 5-strike auto-burn lockout.
- **URL #fragment transport:** Magic-link (\`/d/<id>#<key>\`) and Client Room (\`/r/<id>#<roomKey>\`) keys stay exclusively in the URL fragment, scrubbed from the address bar via \`history.replaceState\` while held in memory.
- **Asymmetric Dropboxes & Team Quorum:** Inbound File Requests (\`/u/<id>\`) wrap keys via ephemeral X25519 ECDH + HKDF-SHA-256. Team Approval dropboxes split the 256-bit master key using M-of-N Shamir secret sharing over GF(256).
- **Verifiable Deletion & Audit Chains:** Server-signed Ed25519 shredding receipts and SHA-256 hash-chained transfer and governance audit logs can be verified offline in any browser at ${base}/verify.
- **Strict Content Security Policy:** Enforces \`default-src 'none'\` with per-request nonced \`script-src\`, \`object-src 'none'\`, \`frame-ancestors 'none'\`, and \`Referrer-Policy: no-referrer\`.

## Core Workflows

1. **Send Files & Secrets (${base}/product/send):**
   - Private magic links, 6-digit email-verified split-key delivery, optional PIN lock, Delete after viewing, max-download caps, scheduled release, bulk CSV dispatch, local image/PDF redaction, watermarked browser previews, and recipient sign-off receipts.
2. **File Requests / Dropboxes (${base}/product/dropboxes):**
   - Accountless client upload portals with guided document checklists, optional partial submission, encrypted intake questions, phone camera scanning / QR handoff, firm custom domains, and optional multi-member Team Approval before decryption.
3. **Client Rooms (${base}/product/rooms):**
   - Temporary two-way encrypted rooms where hosts and accountless guests exchange private notes and files with optional PIN protection, read-only pause controls, and signed deletion receipts.
4. **Client Folders & Governance (${base}/product/matters):**
   - Client-encrypted folder metadata, reusable templates, organization security policies (mandatory PIN, expiration caps, allowed recipient domains, MFA enforcement), Close & burn workflows, and offline-verifiable compliance packs.

## Developer Platform (${base}/docs)

- Scoped API keys (\`gw_live_...\`) for programmatic transfers and File Request automation.
- HMAC-SHA-256 signed outbound webhooks with SSRF protection.
- Zero-knowledge Node CLI and MV3 browser extension (strict CSP, zero third-party crypto dependencies).
- Optional Bring Your Own Storage (BYOS) S3/Cloudflare R2 bucket isolation.

## Plans & Pricing (${base}/pricing)

- **Free Open Beta:** Full browser-side encryption enabled during beta.
- **Standard tiers:** Free (up to 7-day retention), Pro (up to 30-day retention, branding & higher limits), and Team (organizations, RBAC, custom domains, multi-recipient dropboxes, Team Approval, and governance policies).

## Key Links

- Home: ${base}/
- How It Works: ${base}/how-it-works
- Security & Threat Model: ${base}/security
- Verification Tools: ${base}/verify
- Pricing: ${base}/pricing
- Developer Docs: ${base}/docs
- Help Center: ${base}/help
- Solutions: ${base}/solutions
- Compare: ${base}/compare
- Status: ${base}/status
- Changelog: ${base}/changelog
- About: ${base}/about
- Contact: ${base}/contact
- Report Abuse: ${base}/report
- Legal: ${base}/legal/terms | ${base}/legal/privacy | ${base}/legal/acceptable-use | ${base}/legal/dpa | ${base}/legal/refunds
`;
}
