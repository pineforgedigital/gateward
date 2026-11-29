# Gateward — Sitemap, UI States & Design System

- **Document:** `06-SITEMAP-UI.md`
- **Version:** 2.0
- **Scope:** Complete 43-route sitemap for `gateward.dev`, critical zero-knowledge UI states, progressive disclosure rules, and **Crisp Light** design tokens.

---

## 1. Brand Identity & UX Philosophy

- **Visual Tone ("Crisp Light"):** Calm, high-trust, Stripe/1Password-inspired light surfaces with subtle elevation shadows (`gw-shadow-card`, `gw-shadow-elevated`), crisp hairlines, and generous whitespace.
- **Endorsement Rule:** Gateward (`gateward.dev`) is presented as a standalone product. **Pineforge Digital LLC** appears subtly in the site footer and legal pages only.
- **"Complex Engine, Simple Surface":**
  - Everyday workspace (`/app/*`) and recipient (`/d/[id]`, `/u/[id]`, `/r/[id]`, `/p/[slug]`) copy uses calm, plain English (e.g., *"Encrypting locally in your browser..."*, *"Locked in browser RAM"*).
  - Technical specs (SHA-256 hashes, X25519 fingerprints, cipher labels, transfer UUIDs) are tucked inside collapsible `<SecurityDetailsDisclosure>` panels in everyday views, while `/security` and `/verify` present full technical strength.
  - **Progressive Disclosure:** Default creation flows keep sensible defaults visible and tuck advanced options (download caps, embargoes, attestations, watermark previews, custom intake/checklists) inside collapsible drawers showing quiet summary pills when collapsed—auto-expanding when enforced by an Org Security Policy or pre-filled by a template.

---

## 2. Complete Sitemap (`gateward.dev` — 43 Page Routes)

### 2.1 Public Marketing, Product & Trust Pages (23 routes)
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/` | Marketing Landing Page | Hero value prop, interactive zero-knowledge overview, product suite links, primary CTAs, Pineforge Digital footer. |
| `/how-it-works` | Interactive Architecture Walkthrough | Plain-English explanation of `#fragment` keys, 5 MiB chunked streaming, and ephemeral auto-burn lifecycle. |
| `/product/send` | Outbound Transfers Showcase | Magic links, Split-Key Email + 6-digit OTP, 2FA PIN, download budgets, embargoes, and attestations. |
| `/product/dropboxes` | Inbound Dropboxes Showcase | Accountless `/u/[id]` intake, X25519 wrapping, smart checklists, Shamir quorum approvals, and mobile photo capture. |
| `/product/rooms` | Exchange Rooms Showcase | Bi-directional `/r/[id]#<roomKey>` client exchange rooms for multi-day deal/engagement handoffs. |
| `/product/matters` | Client Matters Showcase | Zero-knowledge encrypted matter folders organizing outbound transfers, dropboxes, rooms, and cascade burn. |
| `/solutions` | Industry Solutions Hub | Overview of workflows across regulated and client-service teams. |
| `/solutions/accounting` | Accounting & Tax Teams | Tax return delivery, W-2/1099 intake checklists, and client confirmation receipts. |
| `/solutions/legal` | Legal & Advisory Teams | Matter-scoped exchanges, embargoed releases, M-of-N quorum sign-offs, and Ed25519 shredding receipts. |
| `/solutions/agencies` | Creative & Digital Agencies | Credential handoffs, `.env` sharing, bulk client onboarding, and branded portals. |
| `/solutions/it-security` | IT & Security Engineering | Incident response, break-glass secrets, API keys, signed webhooks, and CLI automation. |
| `/compare/email` | Gateward vs. Email | Why plain email and attachments leak across mail relays and permanent inboxes. |
| `/compare/cloud-drives` | Gateward vs. Cloud Drives | Ephemeral auto-destruction and zero-knowledge client keys vs. persistent link-shared drives. |
| `/compare/client-portals` | Gateward vs. Legacy Portals | Accountless client access in seconds vs. mandatory client logins and bloated portals. |
| `/pricing` | Plans & Limits | Transparent Free, Pro, and Team tier limits, storage caps, and organization features. |
| `/security` | Public Threat Model & Crypto | Full technical breakdown of AES-256-GCM, HKDF, X25519, Shamir `GF(256)`, `#fragment` keys, PoW, and out-of-scope threats. |
| `/verify` | Offline Receipt & Attestation Inspector | Client-side Ed25519 signature verifier (`gateward-receipt-v1`, `gateward-room-receipt-v1`, `gateward-attestation-v1`) and audit chain checker. |
| `/docs` | Product & CLI Documentation | User guide, CLI (`gateward`) reference, API/webhook guide, and security workflow docs. |
| `/help` | Help Center / FAQ | Accountless recipient instructions, recovery key help, and troubleshooting. |
| `/changelog` | Release Changelog | Chronological summary of shipped milestones and platform updates. |
| `/about` | About Gateward | Product mission, ephemerality principles, and Pineforge Digital LLC publisher details. |
| `/legal/terms` | Terms of Service | Clickwrap ToS under Pineforge Digital LLC (liability cap, "as-is" disclaimer, AUP, explicit No-HIPAA/PHI prohibition). |
| `/legal/privacy` | Privacy Policy | Minimal data footprint, ephemeral storage without ciphertext backups, salted IP hashing. |

### 2.2 Authentication & Account Lifecycle (5 routes)
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/login` | Sign In | Passkey (WebAuthn) primary button + email/password fallback. |
| `/signup` | Account Creation | Email + Passkey/Password setup, PoW challenge (`auth_signup`), mandatory ToS checkbox, client-side X25519 keygen, and forced 256-bit Base32 Recovery Key download/confirmation before entering `/app`. |
| `/recovery` | Account Key Recovery | Unwrap X25519 private key locally using `GW-XXXX-...` Recovery Key, complete ECDH possession challenge, and re-wrap under a new password/passkey. |
| `/reset-password` | Email Password Reset | Strict-Mode-safe URL token consumption (`consumeUrlToken`), email-token verification, fresh key/recovery kit options, and vault update. |
| `/verify-email` | Email Change Confirmation | Strict-Mode-safe URL token consumption (`consumeUrlToken`) confirming pending account email changes. |

### 2.3 Authenticated Sender Workspace (`/app/*` — 11 routes)
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/app` | Active Transfers Dashboard | Onboarding checklist, KEK-encrypted private label search/filter, live status badges (`Active`, `Viewed`, `Pending`, `Expired`, `Burned`), `TransferDetailDrawer` with audit timeline, attestations, recipient ack, and **Revoke / Burn Now** kill switch. |
| `/app/send` | Send & Bulk Dispatch | Payload mode toggle (`Text message` / `Upload files`), PII preflight scanner banner, inline image redaction modal, presets, template & matter selectors, Org Security Policy enforcement, **Bulk Dispatch** CSV tab, and undo-send grace banner. |
| `/app/dropboxes` | Client Dropboxes & Intake | Create `/u/[id]` links, configure smart checklist slots & intake questions, review/approve/request replacement on slots, manage **Quorum Ceremonies**, apply dropbox templates, and decrypt inbound bundles in RAM. |
| `/app/rooms` | Client Exchange Rooms | Create & manage `/r/[id]#<roomKey>` bi-directional rooms, set optional 2FA PIN, unlock with Vault keys, exchange encrypted notes & chunked files, burn room, and download Ed25519 room receipt. |
| `/app/matters` | Zero-Knowledge Client Matters | Organize transfers, dropboxes, rooms, and batches under client-encrypted matter folders; one-click cascade **Close & Burn** for the entire matter. |
| `/app/contacts` | Verified Contacts | Pair with Gateward users via X25519 key exchange, verify SHA-256 **Key Fingerprints**, and send direct encrypted drops. |
| `/app/team` | Organizations & RBAC | Create teams, manage members/roles (`owner`, `admin`, `member`), enforce **Org Security Policies**, configure **BYOS S3/R2 storage**, verify **Custom Domains**, and customize **Branded Firm Portals** (`/p/[slug]`). |
| `/app/audit` | Audit Logs & Compliance Packs | Verify personal/org transfer SHA-256 chains and governance SHA-256 chains, download Ed25519 receipts, and export **Auditor Compliance Packs**. |
| `/app/developer` | API Keys & Webhooks | Issue scoped `gw_live_` API keys, configure HMAC-SHA-256 signed webhook endpoints, and inspect delivery attempts. |
| `/app/billing` | Plan & Subscription | View current `Free` / `Pro` / `Team` quotas and manage Stripe checkout/billing portal (or dev billing simulator when enabled). |
| `/app/settings` | Account Security & Preferences | Manage Passkeys & WebAuthn PRF vault unlock, rotate identity keys (`user_keys`), change password, rotate Recovery Key, manage active sessions, configure branding/reminders, or delete account. |

### 2.4 Accountless Recipient & Public Portal Routes (4 routes)
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/d/[id]` | Outbound Reveal Page | Branded header (when configured), bot-proof neutral gate (`POST` on click), optional split-key email 6-digit OTP request/entry, optional 2FA PIN, embargo countdown (`425`), OPFS/RAM chunked decryption progress, masked secret / multi-file bundle download, watermarked preview, sequential attestation card, and one-shot encrypted recipient acknowledgement. |
| `/u/[id]` | Inbound Dropbox Uploader | Tenant-isolated on custom domains, branded header, optional smart checklist slot picker (with staff replacement guidance notes), encrypted intake questions, mobile document capture & Phone QR modal, 5 MiB chunked browser encryption, and delivery confirmation card. |
| `/r/[id]` | Guest Exchange Room Portal | Preserves `#<roomKey>` in the address bar across reloads (`P1-10`) for multi-day guest bookmarks, optional 2FA PIN unlock, live feed of encrypted notes and files, and zero-account bidirectional uploads. |
| `/p/[slug]` | Branded Firm Portal Directory | Publicly lists an organization's `listed_on_portal` active dropboxes with firm logo, accent color, headline, and direct links to `/u/[id]`. |

---

## 3. Critical UI States

### 3.1 Outbound Reveal Page (`/d/[id]`)
1. **Initializing / Missing Key (`#fragment` absent):** `consumeFragmentKey("transfer:" + id)` extracts `#<key>` into `fragment-key-cache.ts` RAM and scrubs the URL without breaking React Strict Mode double-mounts in `next dev`. If absent, no API call is made and the screen displays *"This link is incomplete. The decryption key is missing from the URL."*
2. **Embargoed (`available_at` in future / HTTP `425`):** Live countdown card showing exact release timestamp without exposing ciphertext or decrementing budgets.
3. **Bot-Proof Ready Gate:** Neutral card showing burn-after-viewing or remaining-download notice, optional Split-Key Email OTP flow (`POST /otp/request` with PoW), optional 2FA PIN input, and **Open & view** (`POST /reveal`).
4. **Decrypting:** Determinate chunk progress bar (in-RAM Web Crypto or OPFS Web Worker streaming for large payloads).
5. **Revealed:**
   - **Text secret:** Masked by default with **Show/Hide** toggle and **Copy** button.
   - **Files / Bundles:** Integrity-verified file list with individual/all downloads, optional dynamic watermarked preview, optional chained Ed25519 client attestation (`1..5` steps), and optional encrypted recipient acknowledgement note.
6. **Unavailable (`410 Gone` / `404` / Expired / Burned):** Uniform message (*"This transfer is no longer available. It may have expired, been viewed already, or been revoked by the sender."*) so ID existence is never leaked.
7. **Invalid PIN or OTP (`401`):** Inline remaining-attempts error; 5th failed PIN auto-burns the transfer.

### 3.2 Outbound Creation (`/app/send`) Post-Upload & Undo States
- **Undo-Send Grace Banner (Split-Key Email):** Brief countdown allowing immediate cancel-and-burn or instant email dispatch.
- **Completed Link Card (`#magic-link-output`):** Prominent copyable `https://gateward.dev/d/<id>#<key>` URL, reminder that Gateward never stores the `#fragment` key, and reminder to share any 2FA PIN via a separate channel.

---

## 4. Design System & Tokens ("Crisp Light" — `src/app/globals.css`)

### 4.1 Color Palette
| Token | CSS Variable | Value | Usage |
| :--- | :--- | :--- | :--- |
| Canvas | `--gw-canvas` | `#F7F9FC` | Primary page background |
| Surface | `--gw-surface` | `#FFFFFF` | Elevated cards, drawers, modals |
| Surface Subtle | `--gw-surface-subtle` | `#F3F6FA` | Nested panels, selector bars, code containers |
| Elevated | `--gw-elevated` | `#EEF2F7` | Active tabs, progress tracks, hover surfaces |
| Border / Strong | `--gw-border` / `--gw-border-strong` | `#E3E8EE` / `#CBD5E1` | Structural hairlines & active rings |
| Primary Ink | `--gw-fg` | `#0A2540` | Headings, body copy, primary values |
| Secondary Ink | `--gw-fg-secondary` | `#425466` | Descriptions and supporting labels |
| Muted Ink | `--gw-muted` | `#697386` | Captions, metadata, timestamps |
| Primary Accent | `--gw-accent` | `#4F46E5` | Indigo primary CTAs & active states (hover `#4338CA`, soft `#EEF2FF`; overridable by `--brand-accent` on branded portals) |
| Semantic Success | `--gw-success` / `-fg` / `-soft` | `#059669` / `#047857` / `#ECFDF5` | Verified, unlocked, approved |
| Semantic Warning | `--gw-warning` / `-fg` / `-soft` | `#D97706` / `#B45309` / `#FFFBEB` | Burn-after-view, replacement requested, pending |
| Semantic Danger | `--gw-danger` / `-fg` / `-soft` | `#E11D48` / `#BE123C` / `#FFF1F2` | Burn/revoke actions, failed states |
| Semantic Info | `--gw-info` / `-fg` / `-soft` | `#2563EB` / `#1D4ED8` / `#EFF6FF` | Policy notices, uploaded badges |

### 4.2 Typography & Case Discipline
- **Display & Headings:** `Plus Jakarta Sans` (`--font-display`)
- **UI & Body:** `Inter` (`--font-sans`)
- **Technical Monospace:** `JetBrains Mono` (`--font-mono`) — reserved strictly for hashes, SHA-256 fingerprints, UUIDs, URLs, and code.
- **Label Discipline:** Clean sentence-case labels across all UI headings, buttons, and badges. Avoid `font-mono uppercase` micro-labels anywhere outside `/security` and `/verify`.

### 4.3 Security & Accessibility UI Guardrails
- **Strict CSP Compliance (enforced by `security-audit.test.ts`):**
  - Zero inline JSX `style={{}}` attributes anywhere in `src/`
  - Zero `dangerouslySetInnerHTML` anywhere in `src/`
  - Zero `console.*` calls in non-test `src/`
  - Zero external `<img src="http...">` dependencies (pure JSX/Tailwind or inline SVG only)
- **Accessibility:** WCAG AA contrast, visible 2px accent focus rings on all interactive elements, and `aria-live` status announcements on encryption/decryption progress.
