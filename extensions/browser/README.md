# Gateward Zero-Knowledge Browser Extension (Manifest V3)

A lightweight, zero-dependency companion extension for **Chrome**, **Microsoft Edge**, and **Firefox** that encrypts secret text or files locally in your browser using the native Web Crypto API (`AES-256-GCM` + `HKDF-SHA-256`) and generates ready-to-share `/d/<id>#<key>` links.

100% wire-compatible with [docs/PROTOCOL.md](../../docs/PROTOCOL.md) (v1 secrets/files and v2 multi-file bundles up to 50 files in 5 MiB chunks), so links open natively in `/d/[id]` and `gateward receive`.

---

## Security & Zero-Knowledge Guarantees

- **Zero external dependencies:** Pure ES modules + native `crypto.subtle`. No third-party JS crypto or UI frameworks.
- **Strict MV3 CSP:** `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, zero inline scripts/styles, zero `eval`, zero remote code loading.
- **RAM-only keys & plaintext:** The 256-bit Master Transfer Key (`MTK`), plaintext secrets, file slices, context-menu selections, and generated `#fragment` links never touch `chrome.storage` or `localStorage`, and byte buffers are zeroized (`.fill(0)`) in `try / finally`.
- **Minimal permissions:**
  - `storage` — stores **only** your configured server origin (default `https://gateward.dev`) and scoped `gw_live_*` API key, with one-click **Disconnect & wipe settings**.
  - `contextMenus` — registers `"Encrypt selection with Gateward"` on highlighted text (selection is passed via service-worker RAM only and cleared on consume or 60s timeout).
  - `clipboardWrite` — copies the generated `/d/<id>#<key>` link after encryption completes.
  - No `tabs` content sniffing, no `<all_urls>` host permission. Non-default server origins and separate presigned upload origins (e.g. local MinIO `http://localhost:9000` or BYOS R2/S3) are requested per exact origin on user action via `optional_host_permissions`.

---

## Prerequisites

1. A Gateward account (on `https://gateward.dev` or your local dev server).
2. A scoped Developer API Key (`gw_live_...`) created under **Developer settings** (`/app/developer`) with the `transfers:write` scope (optionally add `transfers:read` if you want the Settings test to verify read access too; write-only keys are also accepted).

---

## Load Unpacked Instructions

### Chrome / Microsoft Edge
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select `extensions/browser/` in this repository.
4. Pin **Gateward** to your toolbar, open it, and enter your server URL + `gw_live_*` API key in **Settings**.

### Firefox (128+)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `extensions/browser/manifest.json`.
4. Open the **Gateward** toolbar popup and configure your server URL + `gw_live_*` API key in **Settings**.

---

## Local Development (`http://localhost:3000` + MinIO)

1. Start Gateward's local stack (`docker compose up -d`, `npm run db:migrate`, `npm run dev`).
2. In the extension **Settings** panel, set **Gateward server URL** to `http://localhost:3000` and paste your local `gw_live_*` API key.
3. Click **Save settings** (the browser will prompt once to allow `http://localhost:3000/*`).
4. When encrypting your first payload against local MinIO (`http://localhost:9000`), presigned chunk PUTs target a different origin than `localhost:3000`. If MinIO CORS blocks the PUT from the extension origin, the popup will show a **Grant upload access & retry** button that requests permission solely for `http://localhost:9000/*` and completes the upload cleanly.

---

## Verification

From the repository root:

```bash
npm run ext:check
npm test
```

- `npm run ext:check` runs `scripts/verify-extension.mjs` to validate `manifest.json`, icons, strict CSP, zero `<all_urls>`, zero inline scripts/styles, and storage hygiene.
- `src/lib/crypto/__tests__/extension-interop.test.ts` verifies byte-for-byte decryption compatibility between `extensions/browser/crypto.js` and `src/lib/crypto/`.

---

## Support & Security Contact

- **Extension & Account Support:** `support@gateward.dev`
- **Security Disclosures:** `security@gateward.dev` (see `https://gateward.dev/.well-known/security.txt`)
