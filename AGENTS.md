# Gateward — AI Agent Instructions

## 1. Project Identity
- **Product:** Gateward (`gateward.dev`) — a standalone, zero-knowledge encrypted file and secret transfer platform.
- **Publisher:** Pineforge Digital LLC (endorsed subtly in the footer only; never brand the product as a side project).
- **Core Philosophy:** "Ephemeral armored truck," NOT a password manager. Payloads always auto-expire (default: 24 hours; configurable: Burn After Viewing, or 1 hour up to 7 days max).

## 2. Tech Stack & Conventions
- **Framework:** Next.js (App Router), React, TypeScript (strict mode).
- **Database:** PostgreSQL (local Docker in dev; managed Postgres in prod).
- **Object Storage:** MinIO (local Docker in dev; Cloudflare R2 in prod) via S3-compatible presigned URLs.
- **Cryptography:** Native **Web Crypto API** only (`crypto.subtle`). Do NOT install third-party JS crypto libraries without explicit approval.
- **Styling & Auth:** Passkeys (WebAuthn) for senders; **accountless** access for recipients.

## 3. Non-Negotiable Zero-Knowledge Rules
1. **Never send plaintext or keys to the server.** All encryption/decryption happens strictly in the browser.
2. **URL `#fragment` keys only:** For magic links (`gateward.dev/d/<id>#<key>`), keys stay in the URL hash fragment and must never be logged, sent in API bodies, or included in query parameters.
3. **Chunked streaming:** Encrypt files in 5 MB chunks with AES-256-GCM and a unique IV/nonce per chunk. Never load entire large files into RAM at once.
4. **Bot-proof Burn After Viewing:** `GET /d/[id]` must only load a landing screen. Fetching ciphertext and triggering burn counters must happen only on an explicit user-triggered `POST` ("Reveal / Decrypt").
5. **Privacy in logs:** Never store raw IP addresses in `audit_events` (salted hashes only). Never log secrets, tokens, or filenames in server console output.
6. **Scope guardrails:** Do NOT add persistent password vault features. Do NOT add HIPAA compliance claims or medical-data workflows.

## 4. Documentation Index (Read Before Editing)
Before implementing features in these areas, read the corresponding spec in `/docs/`:
- Product scope, user flows & expiration rules → `/docs/01-PRD.md`
- Algorithms, chunking, IVs & key exchange → `/docs/02-CRYPTO-SPEC.md`
- Attack vectors, CSP headers & abuse defenses → `/docs/03-THREAT-MODEL.md`
- System topology & presigned upload/download flows → `/docs/04-ARCHITECTURE.md`
- Postgres schema, API contracts & rate limits → `/docs/05-DATABASE-API.md`
- Routes, UI states & design tokens → `/docs/06-SITEMAP-UI.md`

## 5. Agent Workflow
- Plan before editing: outline affected files and verify against the relevant `/docs/` spec before writing code.
- Always run type-checking (`tsc --noEmit`) and relevant tests after changes, and verify the output before reporting completion.
- Never commit `.env` files, secrets, or credentials. Never force-push to `main`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
