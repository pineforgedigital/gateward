# Gateward — Sitemap, UI States & Design System

- **Document:** `06-SITEMAP-UI.md`
- **Version:** 1.0
- **Scope:** Complete route map for `gateward.dev`, critical zero-knowledge UI states, branding rules, and design tokens.

---

## 1. Brand Identity & Aesthetic Direction

- **Visual Tone:** High-trust, industrial B2B security (inspired by Bitwarden, Tailscale, and Linear). Clean geometry, generous whitespace, crisp borders, and zero gimmicky "hacker neon" tropes.
- **Endorsement Rule:** Gateward is a standalone product. **Pineforge Digital LLC** appears only in the subtle site footer (*"Gateward — A Pineforge Digital product"*) and legal pages.
- **Zero-Knowledge UX Clarity:** Every sensitive action (encrypting, decrypting, burning) should give calm, concrete feedback (e.g., *"Encrypting locally in your browser — chunk 2 of 4"*) so non-technical clients understand *why* it is secure without being overwhelmed by jargon.

---

## 2. Complete Sitemap (`gateward.dev`)

### 2.1 Public & Trust Pages
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/` | Marketing Landing Page | Hero value prop ("Zero-knowledge file & secret handoffs"), interactive 3-step visual explainer, primary CTA ("Create Account"), subtle Pineforge Digital footer. |
| `/security` | Public Threat Model & Crypto | Plain-English breakdown of AES-256-GCM, `#fragment` keys, bot-proof burn logic, and explicit out-of-scope threats (builds instant B2B trust). |
| `/legal/terms` | Terms of Service | Clickwrap ToS under Pineforge Digital LLC (liability cap, "as-is" disclaimer, Acceptable Use Policy, explicit No-HIPAA notice). |
| `/legal/privacy` | Privacy Policy | Explains minimal data footprint, auto-burn storage, and salted IP hashing. |

### 2.2 Authentication & Onboarding
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/login` | Sign In | Passkey (WebAuthn) primary button + email/password fallback. |
| `/signup` | Account Creation | Email + Passkey/Password setup, **mandatory Clickwrap ToS checkbox**, client-side X25519 keypair generation, and **forced Recovery Key download/confirmation step** before entering `/app`. |
| `/recovery` | Account Key Recovery | Allows a user who lost their password/passkey to enter their 24-character Recovery Key (`GW-XXXX-...`), unwrap their X25519 private key locally, and re-wrap it under a new credential. |

### 2.3 Authenticated Sender App (`/app/*`)
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/app` | Active Transfers Dashboard | Filterable table of outbound & inbound transfers with live status badges (`Active`, `Viewed`, `Expired`, `Burned`), countdown timers, and a one-click **Revoke / Burn Now** kill switch. |
| `/app/send` | Create Outbound Transfer | Toggle between **Secret (Text/Password)** and **File Upload** (drag-and-drop). Controls for Expiration (**24h default**, Burn After Viewing, 1h, 3d, 7d) and optional **2FA PIN**. |
| `/app/dropboxes` | Inbound Dropboxes (Q2) | Create/manage `gateward.dev/u/[id]` file-request links, view submission counts, and decrypt incoming client files. |
| `/app/contacts` | Verified Contacts (Q3) | Pair with recurring Gateward users, display SHA-256 **Key Fingerprints** for out-of-band verification, and send direct encrypted drops. |
| `/app/audit` | Audit Log | Chronological feed of `created`, `revealed`, `failed_pin`, `burned_manual`, and `burned_auto` events with timestamps and truncated salted IP hashes. |
| `/app/settings` | Account & B2B Branding | Manage Passkeys, verify Recovery Key, and configure optional organization name, logo, and accent color for client handoff pages. |

### 2.4 Accountless Recipient Pages (Zero-Signup)
| Route | Purpose | Key Elements |
| :--- | :--- | :--- |
| `/d/[id]` | Outbound Reveal Page | Branded header (if configured), neutral bot-proof landing screen, optional PIN input, **Reveal / Decrypt** button, and decrypted payload view. |
| `/u/[id]` | Inbound Dropbox Page | Branded header, dropbox title (e.g., *"Q4 Tax Documents"*), max file size indicator, drag-and-drop uploader, and live local encryption progress bar. |

---

## 3. Critical UI States (Must Be Built Explicitly)

### 3.1 Outbound Reveal Page (`/d/[id]`) States
1. **State A — Missing Key (`#fragment` absent):**
   - Immediately detect if `window.location.hash` is empty. Do not call the API. Show: *"This link is incomplete. The decryption key is missing from the URL."*
2. **State B — Ready to Reveal (Bot-Proof Landing):**
   - Neutral card: *"You have an encrypted [secret / file] waiting."*
   - If `burn_after_view` is enabled, display a clear amber warning: *"This payload will permanently self-destruct immediately after you reveal it."*
   - Optional PIN input field (if required) + primary **"Reveal & Decrypt"** button (`POST`).
3. **State C — Decrypting (Chunked Progress):**
   - Progress bar showing chunk download & local Web Crypto decryption (`Decrypting chunk 3 of 12...`).
4. **State D — Revealed:**
   - **Text Secret:** Masked by default with a **Show/Hide** toggle and a **Copy to Clipboard** button.
   - **File:** Triggers browser download of the decrypted file + shows verified integrity badge (*"AES-256-GCM integrity verified"*).
5. **State E — Unavailable (`410 Gone` / Expired / Burned / Invalid ID):**
   - Uniform, calm error screen: *"This transfer is no longer available. It may have expired, been viewed already, or been revoked by the sender."* (Never leak whether an ID previously existed.)
6. **State F — Invalid PIN (`401 Unauthorized`):**
   - Inline error showing remaining attempts (*"Incorrect PIN. 3 attempts remaining before this transfer auto-burns."*).

### 3.2 Outbound Creation (`/app/send`) Post-Upload State
- Display the generated `https://gateward.dev/d/<id>#<key>` link with a prominent **Copy Link** button.
- Remind the sender: *"Gateward does not store this link's decryption key. If you close this window before copying it, you will need to create a new transfer."*
- If a 2FA PIN was set, remind the sender to share the PIN via a **separate channel** (e.g., SMS or phone call).

---

## 4. Design System & Tokens

### 4.1 Color Palette (Dark-First with Crisp Light Mode Support)
- **Backgrounds (Dark):** `#09090B` (Canvas), `#111114` (Card/Surface), `#18181B` (Elevated/Hover).
- **Borders:** `#27272A` (Subtle structural hairlines).
- **Primary Accent (Gateward Brand):** `#10B981` (Emerald-500 — signals verified encryption / active status) or `#0F766E` (Teal-700 in light mode).
- **Semantic Status Colors:**
  - `Active` / `Verified`: Emerald (`#10B981`)
  - `Burn After Viewing` / `Warning`: Amber (`#F59E0B`)
  - `Burned` / `Revoke` / `Error`: Rose (`#F43F5E`)
  - `Expired` / `Neutral`: Zinc (`#71717A`)

### 4.2 Typography
- **UI & Headings:** `Inter` or `Geist Sans` (clean, high legibility for B2B tables and forms).
- **Crypto & Technical Data:** `JetBrains Mono` or `Geist Mono` — strictly used for transfer UUIDs, URLs, SHA-256 Key Fingerprints, Recovery Keys, and revealed passwords/API keys so characters like `0`/`O` and `1`/`l`/`I` are unmistakable.

### 4.3 Accessibility & Security UI Rules
- All interactive buttons and form inputs must meet WCAG AA contrast ratios and support full keyboard navigation.
- Never render user-supplied text (such as secret payloads or dropbox titles) using `dangerouslySetInnerHTML`—always render as escaped plain text.