# Gateward — AI Agent Instructions

## 1. Project Identity & Philosophy
- **Product:** Gateward (`gateward.dev`) — a standalone, zero-knowledge encrypted file, secret, dropbox, and client exchange platform.
- **Publisher:** Pineforge Digital LLC (subtle footer attribution only; never frame Gateward as a side project).
- **Product Boundary:** "Ephemeral armored truck," NOT a password manager or permanent archive. Payloads always auto-expire (default: 24 hours; configurable: Burn After Viewing, or 1 hour up to 7 days on Free / 30 days on Pro & Team).
- **UX Philosophy ("Complex Engine, Simple Surface"):** Keep everyday workspace and client portal copy in calm, plain English. Tuck technical details (hashes, fingerprints, cipher specs) inside collapsible `<SecurityDetailsDisclosure>` panels while keeping `/security` and `/verify` full technical strength.

## 2. Tech Stack & Conventions
- **Framework:** Next.js 16 (App Router), React, TypeScript (strict mode).
- **Database:** PostgreSQL (local Docker in dev; managed Postgres in prod). All schema changes must be idempotent SQL files in `migrations/` **and** synced to `src/lib/db/schema.sql`.
- **Object Storage:** MinIO (dev) / Cloudflare R2 (prod) / BYOS S3-compatible buckets via presigned URLs.
- **Email:** Resend HTTPS API (primary when `RESEND_API_KEY` is set) with standard SMTP fallback via `src/lib/email/mailer.ts` (Mailpit in local dev). All transactional emails use the Crisp Light layout in `src/lib/email/templates.ts` with WCAG-safe CTA contrast and zero leaked filenames/PII.
- **Cryptography & Browser APIs:** Native **Web Crypto API** (`crypto.subtle`), Canvas 2D, and pure SVG only. Do NOT install third-party JS crypto, QR, or heavy WASM libraries without explicit approval.
- **Auth:** Passkeys (WebAuthn) and password auth for senders; **accountless** access for recipients and dropbox/room guests.

## 3. Non-Negotiable Security, Zero-Knowledge & CSP Rules
1. **Zero-knowledge boundary:** Never send plaintext files, filenames, secrets, matter titles, or decryption keys to the server. All encryption/decryption happens strictly in the browser.
2. **URL `#fragment` keys & Strict Mode safety:** Keep magic-link and room keys strictly in `#fragment` (never query params, API bodies, or server logs). Any code that scrubs `window.location.hash` via `history.replaceState` must preserve the extracted key in memory across React Strict Mode double-mounts in `next dev` and clear it on `pagehide`/unmount.
3. **Chunked streaming & RAM hygiene:** Encrypt/decrypt files in 5 MB AES-256-GCM chunks with unique IVs/nonces per chunk. Zero sensitive byte buffers (`.fill(0)`) and revoke temporary `blob:` URLs cleanly on close/unmount.
4. **Bot-proof Burn After Viewing:** `GET /d/[id]` only renders a landing screen. Ciphertext fetch and burn-counter updates happen only on an explicit user-triggered `POST`.
5. **Strict CSP & static guardrails:** Enforce `default-src 'none'` with per-request nonced `script-src`.
   - **Zero** inline `style={{}}` in TS/TSX.
   - **Zero** `dangerouslySetInnerHTML`.
   - **Zero** `console.*` calls in non-test `src/` files.
   - **Zero** external `<img src="http...">` dependencies (use pure JSX/Tailwind or inline SVG).
6. **Privacy & scope:** Never store raw IPs in audit logs (salted hashes only). Do NOT add persistent password vault features, HIPAA compliance claims, or medical-data workflows.

## 4. Design System ("Crisp Light")
- **Palette:** `#F7F9FC` canvas, `#FFFFFF` elevated cards, `#E2E8F0` borders, `#0A2540` primary ink, `#475569` secondary ink, `#4F46E5` Indigo primary accent.
- **Typography:** Use clean sentence-case labels across UI headings, buttons, and badges. Do NOT use `font-mono uppercase` micro-labels anywhere outside `/security` and `/verify` (reserve `font-mono` strictly for hashes, fingerprints, IDs, URLs, and code).
- **Progressive Disclosure:** Keep default creation views simple with sensible defaults and tuck power-user options inside collapsible drawers (showing quiet summary pills when collapsed, and auto-expanding when enforced by an Org Policy or pre-filled by a template).

## 5. Documentation Index (Read Before Editing)
Before implementing features in these areas, read the corresponding spec in `/docs/`:
- Product scope, user flows & expiration rules → `/docs/01-PRD.md`
- Algorithms, chunking, IVs & key exchange → `/docs/02-CRYPTO-SPEC.md`
- Attack vectors, CSP headers & abuse defenses → `/docs/03-THREAT-MODEL.md`
- System topology & presigned upload/download flows → `/docs/04-ARCHITECTURE.md`
- Postgres schema, API contracts & rate limits → `/docs/05-DATABASE-API.md`
- Routes, UI states & design tokens → `/docs/06-SITEMAP-UI.md`

## 6. Agent Workflow & Verification Gate
- **Fresh-thread orientation:** Check `git status` and `git log -n 5` before planning to see the latest shipped milestones.
- **Plan first:** Outline affected files and check backward compatibility before editing.
- **Verification Gate (run before reporting completion):**
  1. If DB changed: run `npm run db:migrate` **twice** (confirming idempotency).
  2. `npm run typecheck` (0 errors)
  3. `npm run lint` (0 errors, 0 warnings)
  4. `npm test` (all Vitest unit tests + `security-audit.test.ts` passing)
  5. `npm run build` (clean production build)
  6. `npm run test:e2e` when changing routes, APIs, auth, crypto, or public pages (all scenarios green)
- **Git hygiene:** Never commit `.env` files, secrets, or credentials. Never force-push to `main`. Leave changes uncommitted until verified unless explicitly asked to commit.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->