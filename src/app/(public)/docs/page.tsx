import type { Metadata } from "next";
import Link from "next/link";
import {
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { buttonStyles, CopyButton, ExternalLinkIcon } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import { API_KEY_SCOPES } from "@/lib/auth/api-keys";
import { CHROME_WEB_STORE_EXTENSION_URL } from "@/lib/config/links";
import { WEBHOOK_EVENTS } from "@/lib/webhooks/validation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Developer Docs | API Keys, Webhooks, CLI & BYOS | Gateward",
  description:
    "Grounded technical reference for Gateward scoped API keys (gw_live_*), HMAC-SHA-256 webhook verification, the zero-knowledge CLI, BYOS S3/R2 buckets, and offline Ed25519 receipts.",
  openGraph: {
    title: "Developer Docs | API Keys, Webhooks, CLI & BYOS | Gateward",
    description:
      "Exact scopes, HMAC signature verification, CLI commands, and offline compliance verification.",
    type: "website",
  },
};

const API_SCOPE_DESCRIPTIONS: Readonly<Record<(typeof API_KEY_SCOPES)[number], string>> = {
  "transfers:write": "Initialize, finalize, and burn transfers via API and CLI.",
  "transfers:read": "List active, viewed, burned, or expired transfers for automation.",
  "dropboxes:manage": "Manage File Requests and intake metadata programmatically.",
  "audit:read": "Fetch hash-chained audit logs, receipts, and Auditor Compliance Packs.",
  "orgs:manage": "Administer organization settings, policies, domains, and storage.",
};

const CLI_COMMANDS = [
  {
    cmd: "gateward send [files_or_dirs...] [--burn] [--max-downloads <1..25>] [--available-at <iso>] [--pin <pin>] [--ttl <duration>] [--stdin] [--json]",
    desc: "Encrypts single files, directories (recursive, symlink-free v2 bundles up to 50 files), or stdin inside local Node Web Crypto and creates a private #fragment link. Interactive TTY runs stream live chunk progress to stderr (suppressed under --json or pipes).",
  },
  {
    cmd: "gateward receive <url> [--pin <pin>] [--out <dir>] [--stdout]",
    desc: "Splits the #fragment MTK locally, verifies any 2FA PIN locally, decrypts chunks in order with live TTY stderr progress, and verifies AES-GCM AAD.",
  },
  {
    cmd: "gateward dropbox upload <url> <files_or_dirs...> [--intake key=value] [--json]",
    desc: "Solves Proof-of-Work and encrypts files or directories + intake answers directly to the dropbox's X25519 or Shamir public envelope.",
  },
  {
    cmd: "gateward transfers list [--status all|active|burned|expired] [--limit <1..100>] [--json]",
    desc: "Lists your recent deliveries using GATEWARD_API_KEY (transfers:read) and GATEWARD_URL.",
  },
  {
    cmd: "gateward burn <transfer-uuid> [--json]",
    desc: "Immediately shreds storage chunks and marks a transfer burned.",
  },
  {
    cmd: "gateward audit verify <file.json> [--json]",
    desc: "Verifies SHA-256 hash continuity across an exported audit chain offline.",
  },
  {
    cmd: "gateward receipt verify <file.json> [--pubkey <b64url>] [--json]",
    desc: "Verifies Ed25519 signatures on a downloaded transfer, room, or compliance receipt offline.",
  },
  {
    cmd: "gateward completion <bash|zsh|powershell|fish>",
    desc: "Emits zero-dependency shell completion scripts for interactive terminal workflows.",
  },
  {
    cmd: "gateward version [--json]",
    desc: "Prints CLI version alongside frozen docs/PROTOCOL.md v1/v2 wire compatibility and cryptographic primitives.",
  },
] as const;

const WEBHOOK_SAMPLE = `import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyGatewardWebhook(
  secret: string,
  rawBody: string,
  signatureHeader: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((p) => p.trim().split("=", 2)),
  );
  const ts = Number(parts.t);
  const candidateHex = parts.v1 ?? "";
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) return false;

  const expectedHex = createHmac("sha256", secret)
    .update(\`\${ts}.\${rawBody}\`, "utf8")
    .digest("hex");

  const a = Buffer.from(candidateHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}`;

export default async function DocsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Developer Docs" },
        ]}
        eyebrow="Developer documentation"
        title="Automate zero-knowledge transfers without weakening the trust boundary."
        description="All payloads still encrypt and decrypt strictly client-side when driven by our CLI or API. Servers manage metadata, signed receipts, and presigned storage URLs."
        primaryCta={{
          href: session ? "/app/developer" : "/signup",
          label: session ? "Manage API Keys & Webhooks" : "Get started free",
        }}
        secondaryCta={{
          href: "/verify",
          label: "Verification Tools",
        }}
      />

      {/* Pure-HTML sticky jump index bar */}
      <div className="sticky top-[57px] z-20 border-b border-border bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-2 overflow-x-auto whitespace-nowrap px-4 py-3 text-xs sm:flex-wrap sm:px-6 sm:py-3.5">
          <span className="shrink-0 font-medium text-muted">Jump to:</span>
          <a
            href="#api-keys"
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-fg-secondary hover:border-accent/50 hover:text-accent"
          >
            API keys &amp; scopes
          </a>
          <a
            href="#webhooks"
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-fg-secondary hover:border-accent/50 hover:text-accent"
          >
            HMAC webhooks
          </a>
          <a
            href="#cli"
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-fg-secondary hover:border-accent/50 hover:text-accent"
          >
            CLI commands
          </a>
          <a
            href="#browser-extension"
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-fg-secondary hover:border-accent/50 hover:text-accent"
          >
            Browser extension
          </a>
          <a
            href="#byos"
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-fg-secondary hover:border-accent/50 hover:text-accent"
          >
            BYOS S3 / R2
          </a>
          <a
            href="#verification"
            className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-fg-secondary hover:border-accent/50 hover:text-accent"
          >
            Receipts &amp; Compliance Packs
          </a>
        </div>
      </div>

      {/* 1. API Keys */}
      <MarketingSection
        id="api-keys"
        copyableAnchor
        tone="canvas"
        eyebrow="Authentication"
        title="Scoped developer API keys"
        description="Create bearer keys in Settings → Developer API Keys (up to 25 active keys per user, 1 to 365 day expiration). Raw keys use the gw_live_ prefix and only their SHA-256 digest is stored."
      >
        <div className="space-y-6">
          <div className="overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-2.5 sm:px-5">
              <p className="text-xs font-medium text-muted">
                HTTP Bearer header format
              </p>
              <CopyButton
                value="Authorization: Bearer gw_live_..."
                label="Copy header"
                copiedLabel="Copied"
                variant="outline"
                size="sm"
              />
            </div>
            <pre className="overflow-x-auto bg-surface px-4 py-3.5 font-mono text-xs leading-relaxed text-fg sm:px-5">
              Authorization: Bearer gw_live_...
            </pre>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-surface gw-shadow-card">
            <table className="w-full border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-subtle text-xs font-medium text-muted">
                  <th className="px-3.5 py-2.5 sm:px-5 sm:py-3">Scope</th>
                  <th className="px-3.5 py-2.5 sm:px-5 sm:py-3">Permitted operations</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {API_KEY_SCOPES.map((scope) => (
                  <tr key={scope}>
                    <td className="px-3.5 py-2.5 font-mono text-xs font-semibold whitespace-nowrap text-accent sm:px-5 sm:py-3">
                      {scope}
                    </td>
                    <td className="px-3.5 py-2.5 text-fg-secondary sm:px-5 sm:py-3">
                      {API_SCOPE_DESCRIPTIONS[scope]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </MarketingSection>

      {/* 2. Webhooks */}
      <MarketingSection
        id="webhooks"
        copyableAnchor
        tone="white"
        eyebrow="Event notifications"
        title="Signed HMAC-SHA-256 webhooks & automation recipes"
        description="Subscribe up to 10 HTTPS endpoints per workspace, test live delivery via POST /api/developer/webhooks/[id]/test (webhook.test), and use metadata-only Automation Recipes for Slack, Microsoft Teams, Zapier, and n8n. Outbound deliveries validate target hosts against SSRF private-IP rules, disable automatic redirects, and retry up to 5 times (30s, 2m, 10m, 1h, 6h)."
      >
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-border bg-canvas p-5">
              <h3 className="font-display text-base font-semibold text-fg">
                Outgoing HTTP headers
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-fg-secondary">
                <li>
                  <span className="font-mono font-medium text-fg">
                    User-Agent
                  </span>
                  : <span className="font-mono">Gateward-Webhooks/1.0</span>
                </li>
                <li>
                  <span className="font-mono font-medium text-fg">
                    X-Gateward-Event
                  </span>
                  : Event name (e.g.{" "}
                  <span className="font-mono">transfer.revealed</span>)
                </li>
                <li>
                  <span className="font-mono font-medium text-fg">
                    X-Gateward-Delivery
                  </span>
                  : Unique delivery UUID
                </li>
                <li>
                  <span className="font-mono font-medium text-fg">
                    X-Gateward-Timestamp
                  </span>
                  : Unix seconds timestamp
                </li>
                <li>
                  <span className="font-mono font-medium text-fg">
                    X-Gateward-Signature
                  </span>
                  : <span className="font-mono">t=&lt;unix_sec&gt;,v1=&lt;hex&gt;</span>{" "}
                  (300s replay tolerance over{" "}
                  <span className="font-mono">{`\${timestamp}.\${rawBody}`}</span>)
                </li>
              </ul>
            </div>

            <div className="rounded-2xl border border-border bg-canvas p-5">
              <h3 className="font-display text-base font-semibold text-fg">
                Subscribed event types ({WEBHOOK_EVENTS.length})
              </h3>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {WEBHOOK_EVENTS.map((ev) => (
                  <span
                    key={ev}
                    className="rounded-lg border border-border bg-surface px-2 py-1 font-mono text-[11px] text-fg-secondary"
                  >
                    {ev}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-2.5 sm:px-5">
              <p className="text-xs font-medium text-muted">
                Node.js HMAC-SHA-256 verification example
              </p>
              <CopyButton
                value={WEBHOOK_SAMPLE}
                label="Copy snippet"
                copiedLabel="Copied"
                variant="outline"
                size="sm"
              />
            </div>
            <pre className="overflow-x-auto bg-surface px-4 py-4 font-mono text-xs leading-relaxed text-fg sm:px-5">
              {WEBHOOK_SAMPLE}
            </pre>
          </div>
        </div>
      </MarketingSection>

      {/* 3. CLI */}
      <MarketingSection
        id="cli"
        copyableAnchor
        tone="canvas"
        eyebrow="Command-line tool"
        title="Zero-knowledge gateward CLI"
        description="Configure GATEWARD_API_KEY and GATEWARD_URL (or GATEWARD_SERVER_URL) in your environment or pass --api-key and --server flags."
      >
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card">
          {CLI_COMMANDS.map((entry) => {
            const commandTitle = entry.cmd.split(" ").slice(0, 2).join(" ");
            return (
              <div key={entry.cmd} className="p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-fg">
                    {commandTitle}
                  </span>
                  <CopyButton
                    value={entry.cmd}
                    label="Copy"
                    copiedLabel="Copied"
                    variant="outline"
                    size="sm"
                  />
                </div>
                <pre className="mt-2.5 overflow-x-auto rounded-lg border border-border bg-canvas px-3.5 py-2.5 font-mono text-xs leading-relaxed text-accent">
                  {entry.cmd}
                </pre>
                <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                  {entry.desc}
                </p>
              </div>
            );
          })}
        </div>
      </MarketingSection>

      {/* 3b. Browser Extension */}
      <MarketingSection
        id="browser-extension"
        copyableAnchor
        tone="white"
        eyebrow="Companion extension"
        title="Zero-knowledge Manifest V3 browser extension"
        description="Encrypt secret text, right-click page selections, or up to 50 files locally in Chrome, Edge, or Firefox via native Web Crypto without third-party dependencies."
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-canvas p-5">
            <h3 className="font-display text-base font-semibold text-fg">
              Protocol parity &amp; storage hygiene
            </h3>
            <ul className="mt-3 space-y-2 text-xs text-fg-secondary">
              <li>
                <span className="font-medium text-fg">Wire format:</span> Native{" "}
                <span className="font-mono text-fg">AES-256-GCM</span> 5 MiB chunks and{" "}
                <span className="font-mono text-fg">HKDF-SHA-256</span> matching{" "}
                <span className="font-mono text-fg">docs/PROTOCOL.md</span> v1/v2.
              </li>
              <li>
                <span className="font-medium text-fg">RAM-only keys:</span>{" "}
                <span className="font-mono text-fg">MTK</span>, plaintext, and generated{" "}
                <span className="font-mono text-fg">#fragment</span> links never touch{" "}
                <span className="font-mono text-fg">storage.local</span> and are zeroized in{" "}
                <span className="font-mono text-fg">try / finally</span>.
              </li>
              <li>
                <span className="font-medium text-fg">Minimal permissions:</span> Uses only{" "}
                <span className="font-mono text-fg">storage</span>,{" "}
                <span className="font-mono text-fg">contextMenus</span>, and{" "}
                <span className="font-mono text-fg">clipboardWrite</span> with zero{" "}
                <span className="font-mono text-fg">&lt;all_urls&gt;</span> access.
              </li>
            </ul>
          </div>

          <div className="rounded-2xl border border-border bg-canvas p-5">
            <h3 className="font-display text-base font-semibold text-fg">
              Install &amp; connect in 60 seconds
            </h3>
            <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-fg-secondary">
              <li>
                Install{" "}
                <strong className="font-medium text-fg">
                  Gateward: Private File &amp; Secret Share
                </strong>{" "}
                from the Chrome Web Store (works on Chrome, Edge, Brave, and Arc).
              </li>
              <li>
                Open{" "}
                <Link href={session ? "/app/developer" : "/signup"} className="text-accent underline">
                  API &amp; Integrations
                </Link>{" "}
                and create a scoped key with{" "}
                <span className="font-mono text-fg">transfers:write</span> (add{" "}
                <span className="font-mono text-fg">transfers:read</span> for
                connection checks).
              </li>
              <li>
                Paste your <span className="font-mono text-fg">gw_live_...</span>{" "}
                key into the extension popup and click{" "}
                <strong className="font-medium text-fg">Save &amp; connect</strong>.
              </li>
            </ol>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <a
                href={CHROME_WEB_STORE_EXTENSION_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`${buttonStyles({ variant: "primary", size: "sm" })} w-full justify-center sm:w-auto`}
              >
                <span>Install from Chrome Web Store</span>
                <ExternalLinkIcon className="h-3.5 w-3.5" />
              </a>
              <Link
                href={session ? "/app/developer" : "/signup"}
                className={`${buttonStyles({ variant: "secondary", size: "sm" })} w-full justify-center sm:w-auto`}
              >
                {session ? "Open API & Integrations" : "Get started free"}
              </Link>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Firefox or source-repo verification: load{" "}
              <span className="font-mono text-fg">extensions/browser/</span> in{" "}
              <span className="font-mono text-fg">about:debugging</span> and run{" "}
              <span className="font-mono text-fg">npm run ext:check</span> to
              verify strict MV3 CSP and zero-dependency rules.
            </p>
          </div>
        </div>
      </MarketingSection>

      {/* 4. BYOS S3 / R2 */}
      <MarketingSection
        id="byos"
        copyableAnchor
        tone="canvas"
        eyebrow="Bring your own storage"
        title="BYOS S3 & Cloudflare R2 isolation"
        description="Organization owners and admins can configure a dedicated S3-compatible bucket in Team settings. Access credentials are encrypted at rest with AES-256-GCM before storage."
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-canvas p-5">
            <h3 className="font-display text-base font-semibold text-fg">
              Required configuration fields
            </h3>
            <ul className="mt-3 space-y-2 text-xs text-fg-secondary">
              <li>
                <span className="font-mono font-medium text-fg">endpoint</span>: HTTPS S3 or Cloudflare R2 endpoint URL
              </li>
              <li>
                <span className="font-mono font-medium text-fg">region</span>: Bucket region identifier (e.g.{" "}
                <span className="font-mono">auto</span> or{" "}
                <span className="font-mono">us-east-1</span>)
              </li>
              <li>
                <span className="font-mono font-medium text-fg">bucket</span>: DNS-compatible bucket name
              </li>
              <li>
                <span className="font-mono font-medium text-fg">
                  force_path_style
                </span>{" "}
                : Path-style routing flag (default <span className="font-mono">true</span>)
              </li>
              <li>
                <span className="font-mono font-medium text-fg">
                  access_key_id
                </span>{" "}
                &amp;{" "}
                <span className="font-mono font-medium text-fg">
                  secret_access_key
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-2xl border border-border bg-canvas p-5">
            <h3 className="font-display text-base font-semibold text-fg">
              Live connectivity &amp; purge test
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
              Run <span className="font-mono text-fg">POST /api/orgs/[id]/storage/test</span>{" "}
              (or click Test Connection in Team settings) to validate signed PUT/GET/DELETE round-trips before routing production ciphertext to your bucket.
            </p>
          </div>
        </div>
      </MarketingSection>

      {/* 5. Verification & Compliance Packs */}
      <MarketingSection
        id="verification"
        copyableAnchor
        tone="white"
        eyebrow="Offline verification"
        title="Ed25519 receipts, public keys & gateward-compliance-pack-v1"
        description="Verify deletion receipts, signed delivery attestations, and full compliance exports locally without querying Gateward at audit time."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="p-6">
            <h3 className="font-display text-base font-semibold tracking-[-0.015em] text-fg">
              Public verification keys
            </h3>
            <p className="mt-2 font-mono text-xs text-accent">
              GET /api/well-known/receipt-keys
            </p>
            <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
              Returns the active Ed25519 key identifier alongside Base64URL raw and SPKI public keys.
            </p>
          </div>

          <div className="p-6">
            <h3 className="font-display text-base font-semibold tracking-[-0.015em] text-fg">
              Transfer &amp; room receipts
            </h3>
            <p className="mt-2 font-mono text-xs text-accent">
              GET /api/transfers/[id]/receipt
            </p>
            <p className="mt-2 font-mono text-xs text-accent">
              GET /api/rooms/[id]/receipt
            </p>
            <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
              Exports Ed25519 signed lifecycle receipts documenting creation, opens, and erasure.
            </p>
          </div>

          <div className="p-6">
            <h3 className="font-display text-base font-semibold tracking-[-0.015em] text-fg">
              Auditor Compliance Pack
            </h3>
            <p className="mt-2 font-mono text-xs text-accent">
              GET /api/audit/compliance-pack
            </p>
            <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
              Exports <span className="font-mono">gateward-compliance-pack-v1</span> JSON bundles (up to 2,000 events and 500 attestations) verifiable offline in{" "}
              <Link href="/verify" className="text-accent underline">
                Verification Tools
              </Link>
              .
            </p>
          </div>
        </div>
      </MarketingSection>

      <MarketingCtaBand
        title="Inspect signatures and cipher framing interactively"
        description="Open our browser-only Verification Tools or generate scoped API keys in your workspace."
        primaryCta={{
          href: "/verify",
          label: "Open Verification Tools",
        }}
        secondaryCta={{
          href: session ? "/app/developer" : "/signup",
          label: session ? "Open Developer Settings" : "Get started free",
        }}
        tertiaryCta={{
          href: "/security",
          label: "Security Architecture",
        }}
      />
    </div>
  );
}
