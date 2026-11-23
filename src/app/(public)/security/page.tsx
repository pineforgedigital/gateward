import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Security & Threat Model — Gateward",
  description:
    "Plain-English breakdown of Gateward's client-side Web Crypto architecture, security headers, and explicit threat-model boundaries.",
};

const CRYPTO_LAYERS = [
  {
    label: "Payload & Chunk Encryption",
    value: "AES-256-GCM · 5 MiB chunks",
    detail:
      "Every transfer generates a random 256-bit Master Transfer Key (MTK) via the native browser Web Crypto API. Files and text secrets are encrypted in fixed 5 MiB chunks with unique 96-bit IVs and chunk-bound Additional Authenticated Data (transfer_uuid, chunkIndex, isLastChunk) to detect tampering, reordering, or truncation.",
  },
  {
    label: "Subkey Isolation",
    value: "HKDF-SHA-256",
    detail:
      "The MTK derives independent 256-bit AES-GCM subkeys for encrypted metadata (filename, MIME type, size) and chunk payloads. Optional 2FA PINs mix a PBKDF2-derived 256-bit secret into HKDF input key material inside the browser.",
  },
  {
    label: "URL #fragment Key Transport",
    value: "Referrer-Policy: no-referrer",
    detail:
      "For outbound magic links (/d/<id>#<key>), the decryption key stays strictly inside the URL hash fragment and is never sent in HTTP requests or query parameters. On reveal, the browser parses the key into RAM and immediately strips the #fragment via history.replaceState.",
  },
  {
    label: "Asymmetric Dropboxes & Contacts",
    value: "X25519 + SHA-256 Fingerprints",
    detail:
      "Inbound Encrypted Dropboxes (/u/[id]) and Verified Contacts wrap each transfer's MTK to the recipient's X25519 public key using an ephemeral X25519 keypair and HKDF-SHA-256. Recurring contacts compare human-readable SHA-256 key fingerprints out-of-band.",
  },
  {
    label: "Account Keys & PIN Protection",
    value: "600k PBKDF2 + Argon2id",
    detail:
      "Account passwords and optional transfer PINs pass through 600,000-iteration client-side PBKDF2-HMAC-SHA-256 split-key derivation. Only the verification half reaches the server (hashed with Argon2id); the key-encryption half never leaves your browser.",
  },
  {
    label: "Bot-Proof Burn & Strict CSP",
    value: "GET landing · POST reveal · CSP nonces",
    detail:
      "Opening GET /d/[id] only loads a neutral confirmation page so link-preview scanners cannot trigger Burn After Viewing. Every response enforces per-request CSP nonces ('strict-dynamic'), frame-ancestors 'none', and img-src 'self' blob: data:.",
  },
] as const;

const PROTECTED_VECTORS = [
  {
    vector: "Database or Object Storage Compromise",
    defense:
      "Payloads, original filenames, and MIME types are encrypted with AES-256-GCM before upload. URL #fragment keys never reach the server, and account private keys are wrapped client-side.",
  },
  {
    vector: "XSS & Third-Party Script Injection",
    defense:
      "Strict per-request cryptographic nonce CSP ('strict-dynamic'), zero dangerouslySetInnerHTML, minimal frontend dependencies, and narrow connect-src rules blocking unauthorized exfiltration.",
  },
  {
    vector: "Slack, iMessage & Email Link-Preview Scanners",
    defense:
      "GET /d/[id] renders only a bot-proof landing screen. Fetching presigned ciphertext URLs and incrementing burn counters require an explicit user-triggered POST.",
  },
  {
    vector: "PIN & Auth Brute-Force Attacks",
    defense:
      "600,000-iteration client PBKDF2 + server Argon2id verification, PostgreSQL sliding-window rate limiting (429 Retry-After), and hard auto-burn after 5 failed transfer PIN attempts.",
  },
  {
    vector: "Chunk Reordering, Swapping, or Truncation",
    defense:
      "Each chunk's AES-GCM AAD binds the transfer UUID, sequential chunkIndex, and isLastChunk flag. Modified or reordered chunks fail authentication with a Web Crypto OperationError.",
  },
  {
    vector: "Clickjacking & UI Redressing",
    defense:
      "Enforces frame-ancestors 'none' in CSP alongside X-Frame-Options: DENY across dynamic routes.",
  },
  {
    vector: "Server Key-Substitution MITM (Contacts)",
    defense:
      "Account directories surface SHA-256 X25519 key fingerprints so paired contacts can confirm identity keys out-of-band before exchanging direct drops.",
  },
  {
    vector: "Abusive Storage Exhaustion & Orphaned Blobs",
    defense:
      "Short-lived presigned S3 PUT URLs, strict per-transfer/account rate limits, immediate manual Kill Switch purging, and a scheduled background reaper purging abandoned and expired chunks.",
  },
] as const;

const OUT_OF_SCOPE_RISKS = [
  {
    title: "Compromised Sender or Recipient Endpoints",
    detail:
      "If malware, a keylogger, or an attacker controls the device where encryption or decryption occurs, client-side cryptography cannot shield plaintext already in screen memory or RAM.",
  },
  {
    title: "Malicious Browser Extensions",
    detail:
      "Privileged browser extensions running inside your browser profile can inspect DOM content, clipboard state, or URL fragments outside web-origin Content Security Policy boundaries.",
  },
  {
    title: "Authorized Recipient Exfiltration",
    detail:
      "Once a legitimate recipient decrypts a file or secret, Gateward cannot stop them from saving a local copy, taking screenshots, or forwarding the plaintext through another channel.",
  },
  {
    title: "Loss of Both Password and Recovery Key",
    detail:
      "Because Gateward never stores unwrapped private keys or plaintext #fragment keys, losing both your password and your 256-bit Recovery Key permanently locks your asymmetric inbox.",
  },
] as const;

export default function SecurityPage() {
  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Threat Model &amp; Cryptography
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">
          How Gateward protects ephemeral handoffs
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-zinc-400">
          Gateward treats the server, PostgreSQL metadata store, and S3-compatible
          object storage as an untrusted blind relay. All encryption and
          decryption execute locally inside your browser using native Web Crypto
          primitives — plaintext files, original filenames, MIME types, and
          decryption keys never cross our trust boundary.
        </p>

        <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CRYPTO_LAYERS.map((layer) => (
            <div
              key={layer.label}
              className="rounded-md border border-border bg-canvas p-5"
            >
              <p className="font-mono text-[11px] text-muted uppercase">
                {layer.label}
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-accent">
                {layer.value}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                {layer.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          In-Scope Defenses
        </p>
        <h2 className="mt-1 text-xl font-semibold text-zinc-50">
          What Gateward protects against
        </h2>

        <div className="mt-6 overflow-hidden rounded-md border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border bg-canvas font-mono text-[11px] text-muted uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Attack Vector</th>
                <th className="px-4 py-3 font-medium">Technical Defense</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {PROTECTED_VECTORS.map((item) => (
                <tr key={item.vector}>
                  <td className="px-4 py-3.5 align-top font-medium text-zinc-100 sm:w-64">
                    {item.vector}
                  </td>
                  <td className="px-4 py-3.5 leading-relaxed text-zinc-400">
                    {item.defense}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-warning/30 bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-warning uppercase">
          Explicit Trust Boundaries
        </p>
        <h2 className="mt-1 text-xl font-semibold text-zinc-50">
          What Gateward does not protect against
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          No web platform can neutralize every adversary. Gateward documents its
          non-protected scenarios plainly so teams can verify operational fit.
        </p>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {OUT_OF_SCOPE_RISKS.map((risk) => (
            <div
              key={risk.title}
              className="rounded-md border border-border bg-canvas p-5"
            >
              <h3 className="text-sm font-semibold text-zinc-100">
                {risk.title}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                {risk.detail}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5 text-xs">
          <span className="text-muted">
            Review how Gateward handles metadata and retention in our{" "}
            <Link
              href="/legal/privacy"
              className="text-accent underline hover:text-emerald-300"
            >
              Privacy Policy
            </Link>
            .
          </span>
          <Link
            href="/signup"
            className="rounded-md bg-accent px-4 py-2 font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            Create Zero-Knowledge Account
          </Link>
        </div>
      </section>
    </div>
  );
}
