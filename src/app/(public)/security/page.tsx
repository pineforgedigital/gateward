import type { Metadata } from "next";
import Link from "next/link";
import { ArchitectureDiagram } from "@/components/public/ArchitectureDiagram";
import { LiveZeroKnowledgeDemo } from "@/components/public/marketing/LiveZeroKnowledgeDemo";
import { MarketingBreadcrumbs } from "@/components/public/marketing/MarketingPrimitives";
import { AlertBanner, buttonStyles, Card } from "@/components/ui";

export const metadata: Metadata = {
  title: "Security & Threat Model | Gateward",
  description:
    "Technical breakdown of Gateward's browser-side Web Crypto architecture, security headers, and explicit threat-model boundaries.",
};

const CRYPTO_LAYERS = [
  {
    label: "Payload & Chunk Encryption",
    value: "AES-256-GCM · 5 MiB chunks",
    detail:
      "Every transfer and exchange room item generates a random 256-bit key via native browser Web Crypto. Files and secrets encrypt in fixed 5 MiB chunks with unique 96-bit IVs and chunk-bound Additional Authenticated Data (UUID, chunkIndex, isLastChunk) to detect tampering, reordering, or truncation.",
  },
  {
    label: "Subkey & Room Isolation",
    value: "HKDF-SHA-256",
    detail:
      "Master keys derive isolated 256-bit AES-GCM subkeys for encrypted metadata (filename, MIME type, intake responses) and payload chunks. Optional 2FA PINs mix a 600k PBKDF2 secret into HKDF input key material inside the browser.",
  },
  {
    label: "URL #fragment Key Transport",
    value: "Referrer-Policy: no-referrer",
    detail:
      "For outbound magic links (/d/<id>#<key>) and Exchange Rooms (/r/<id>#<roomKey>), keys stay strictly inside the URL hash fragment and never cross the network. On /d/[id] reveal, the browser parses the key into RAM and strips the #fragment via history.replaceState.",
  },
  {
    label: "Asymmetric Dropboxes & Quorum",
    value: "X25519 + GF(256) Shamir",
    detail:
      "Inbound Dropboxes (/u/[id]) and Verified Contacts wrap keys via ephemeral X25519 ECDH + HKDF-SHA-256. Team Shamir Dropboxes split the 256-bit MTK across M-of-N GF(256) shares (polynomial 0x11b) so M partner approvals must finalize decryption.",
  },
  {
    label: "Account Keys & Hardware Unlock",
    value: "600k PBKDF2 + Argon2id + PRF",
    detail:
      "Account passwords and transfer PINs pass through 600,000-iteration client PBKDF2-HMAC-SHA-256 split-key derivation; only the verifier half hits the server (Argon2id hashed). Passkey PRF binds hardware biometrics directly to your key vault.",
  },
  {
    label: "Verifiable Shredding & Strict CSP",
    value: "Ed25519 + SHA-256 + CSP nonces",
    detail:
      "GET /d/[id] renders only a bot-proof confirmation page. Manual burns, auto-burns, and room purges issue Ed25519 signed receipts linked alongside SHA-256 hash-chained audit logs, enforced under per-request nonce CSP ('strict-dynamic', frame-ancestors 'none').",
  },
] as const;

const PROTECTED_VECTORS = [
  {
    vector: "Database or Object Storage Compromise",
    defense:
      "Payloads, original filenames, MIME types, intake responses, and room notes are AES-256-GCM encrypted before upload. URL #fragment keys never reach the server, and account private keys and BYOS credentials are wrapped cleanly.",
  },
  {
    vector: "XSS & Third-Party Script Injection",
    defense:
      "Strict per-request cryptographic nonce CSP (default-src 'none', 'strict-dynamic'), zero unsafe HTML injection, zero inline style attributes, and narrow connect-src rules scoping S3/BYOS origins.",
  },
  {
    vector: "Slack, iMessage & Email Link-Preview Scanners",
    defense:
      "GET /d/[id] renders only a bot-proof landing screen. Fetching presigned ciphertext URLs and incrementing burn/download counters require an explicit user-triggered POST.",
  },
  {
    vector: "PIN, OTP & Auth Brute-Force / Abuse Floods",
    defense:
      "600k PBKDF2 + Argon2id verification, PostgreSQL sliding-window rate limits (429 Retry-After), stateless Web Worker Proof-of-Work anti-abuse headers with replay locking, and atomic 5-strike auto-burn.",
  },
  {
    vector: "Chunk Reordering, Swapping, or Truncation",
    defense:
      "Each chunk's AES-GCM AAD binds the transfer/item UUID, sequential chunkIndex, and isLastChunk flag. Modified or reordered chunks fail authentication with Web Crypto OperationError.",
  },
  {
    vector: "Clickjacking & Custom-Domain Tenant Crossover",
    defense:
      "Enforces frame-ancestors 'none' and X-Frame-Options: DENY, strips untrusted client tenant headers in proxy middleware, and isolates custom domains strictly to active organization portals.",
  },
  {
    vector: "Server Key-Substitution MITM (Contacts & Rotation)",
    defense:
      "Verified Contacts expose SHA-256 X25519 key fingerprints for out-of-band verification alongside versioned X25519 identity key rotation retaining decrypt-only historical access.",
  },
  {
    vector: "Orphaned Storage & Unpurged Burn Ciphertext",
    defense:
      "Immediate manual Kill Switch purging, plan-enforced TTL ceilings (up to 7 days on Free, 30 days on Pro/Team), S3/BYOS prefix deletion + DB ciphertext overwrite on room/transfer burn, and SKIP LOCKED background reaper sweeps.",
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
  {
    title: "Split-Key Email Delivery (Transient Server Relay)",
    detail:
      "When you choose Split-Key Email delivery without a 2FA PIN, the email half (KeyA) passes briefly through server memory solely to dispatch the recipient handoff email before being discarded — it is never written to PostgreSQL, background jobs, or logs. For cryptographic isolation even from an actively compromised server process, add a 2FA PIN or share the magic link directly.",
  },
] as const;

export default function SecurityPage() {
  return (
    <div>
      <section className="border-b border-border/80 bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12 lg:py-16">
          <MarketingBreadcrumbs
            items={[{ label: "Home", href: "/" }, { label: "Security Architecture" }]}
            className="mb-3 sm:mb-4"
          />
          <h1 className="font-display text-[1.75rem] leading-[1.16] font-semibold tracking-tight text-fg sm:text-4xl">
            How Gateward protects short-lived transfers
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-fg-secondary sm:text-base">
            Gateward treats the server, PostgreSQL metadata store, and S3/R2
            object storage as an untrusted blind relay. All encryption and
            decryption execute locally inside your browser using native Web
            Crypto primitives: plaintext files, original filenames, intake
            responses, and decryption keys never cross our trust boundary.
          </p>

          <nav
            aria-label="Trust center sections"
            className="mt-6 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center"
          >
            <Link
              href="/security"
              aria-current="page"
              className="rounded-lg border border-accent bg-accent-soft px-3 py-2 text-center text-xs font-semibold text-accent sm:px-3.5 sm:py-1.5"
            >
              Security Architecture
            </Link>
            <Link
              href="/verify"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg sm:px-3.5 sm:py-1.5"
            >
              Verification Tools
            </Link>
            <Link
              href="/status"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg sm:px-3.5 sm:py-1.5"
            >
              System Status
            </Link>
            <Link
              href="/legal/dpa"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg sm:px-3.5 sm:py-1.5"
            >
              DPA &amp; Privacy
            </Link>
          </nav>
        </div>
      </section>

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:space-y-8 sm:px-6 sm:py-12">
        <Card padding="md" className="sm:p-8">
          <div>
            <ArchitectureDiagram />
          </div>

        <div className="mt-6 grid gap-3.5 sm:mt-8 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {CRYPTO_LAYERS.map((layer) => (
            <div
              key={layer.label}
              className="rounded-md border border-border bg-surface-subtle p-4 sm:p-5"
            >
              <p className="font-mono text-[11px] text-muted uppercase">
                {layer.label}
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-accent">
                {layer.value}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                {layer.detail}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <Card padding="md" className="sm:p-8">
        <div className="mb-5">
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Interactive Proof
          </p>
          <h2 className="mt-1 font-display text-xl font-semibold text-fg">
            Inspect what our servers actually receive
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-fg-secondary">
            Edit the sample filename or secret note below. Your browser encrypts
            it locally with native Web Crypto AES-256-GCM while keeping the
            unlock key strictly inside the{" "}
            <code className="font-mono text-xs text-fg">#fragment</code>.
          </p>
        </div>
        <LiveZeroKnowledgeDemo />
      </Card>

      <Card padding="md" className="sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          In-Scope Defenses
        </p>
        <h2 className="mt-1 font-display text-xl font-semibold text-fg">
          What Gateward protects against
        </h2>

        <dl className="mt-5 divide-y divide-border rounded-md border border-border bg-surface md:hidden">
          {PROTECTED_VECTORS.map((item) => (
            <div key={item.vector} className="space-y-1.5 px-4 py-3.5">
              <dt className="text-xs font-semibold text-fg">{item.vector}</dt>
              <dd className="text-xs leading-relaxed text-fg-secondary">
                {item.defense}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-6 hidden overflow-x-auto rounded-md border border-border md:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border bg-surface-subtle font-mono text-[11px] text-muted uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Attack Vector</th>
                <th className="px-4 py-3 font-medium">Technical Defense</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {PROTECTED_VECTORS.map((item) => (
                <tr key={item.vector}>
                  <td className="px-4 py-3.5 align-top font-medium text-fg sm:w-64">
                    {item.vector}
                  </td>
                  <td className="px-4 py-3.5 leading-relaxed text-fg-secondary">
                    {item.defense}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card variant="warning" padding="md" className="sm:p-10">
        <p className="font-mono text-xs tracking-widest text-warning-fg uppercase">
          Explicit Trust Boundaries
        </p>
        <h2 className="mt-1 font-display text-xl font-semibold text-fg">
          What Gateward does not protect against
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
          No web platform can neutralize every adversary. Gateward documents its
          non-protected scenarios plainly so teams can verify operational fit.
        </p>

        <div className="mt-5 grid gap-3.5 sm:mt-6 sm:grid-cols-2 sm:gap-4">
          {OUT_OF_SCOPE_RISKS.map((risk) => (
            <div
              key={risk.title}
              className="rounded-md border border-border bg-surface-subtle p-4 sm:p-5"
            >
              <h3 className="text-sm font-semibold text-fg">{risk.title}</h3>
              <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                {risk.detail}
              </p>
            </div>
          ))}
        </div>

        <AlertBanner variant="warning" className="mt-6">
          Gateward is a short-lived transfer platform and is{" "}
          <strong>not HIPAA-compliant</strong>; Protected Health Information
          (PHI) is prohibited. To report a security vulnerability or urgent abuse
          issue, contact{" "}
          <a
            href="mailto:security@gateward.dev"
            className="text-accent underline"
          >
            security@gateward.dev
          </a>{" "}
          (also published at{" "}
          <a
            href="/.well-known/security.txt"
            className="font-mono text-accent underline"
          >
            /.well-known/security.txt
          </a>
          ). Review our{" "}
          <Link href="/legal/privacy" className="text-accent underline">
            Privacy Policy
          </Link>{" "}
          and{" "}
          <Link href="/legal/terms" className="text-accent underline">
            Terms of Service
          </Link>
          .
        </AlertBanner>

        <div className="mt-6 flex flex-col gap-2.5 border-t border-border pt-5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <Link
            href="/verify"
            className={`${buttonStyles({ variant: "secondary", size: "sm" })} w-full justify-center sm:w-auto`}
          >
            Inspect Crypto Live (/verify)
          </Link>
          <Link
            href="/signup"
            className={`${buttonStyles({ variant: "primary", size: "sm" })} w-full justify-center sm:w-auto`}
          >
            Create Zero-Knowledge Account
          </Link>
        </div>
      </Card>
      </div>
    </div>
  );
}
