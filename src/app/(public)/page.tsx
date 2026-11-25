import Link from "next/link";
import { ArchitectureDiagram } from "@/components/public/ArchitectureDiagram";
import { Badge, buttonStyles, Card } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const CAPABILITIES = [
  {
    badge: "Split-Key Email + Undo-Send",
    title: "Two-Key Turn email delivery with 6-digit OTP",
    description:
      "Your link carries only #KeyA while KeyB rests on Gateward until the recipient confirms a single-use 6-digit OTP — plus a 15-second Undo-Send buffer before dispatch.",
  },
  {
    badge: "Team & Shamir Quorum",
    title: "M-of-N GF(256) team dropboxes & RBAC",
    description:
      "External /u/[id] uploaders wrap keys for every active teammate or split secrets via M-of-N Shamir quorum policies so M approvals must finalize before decryption.",
  },
  {
    badge: "Exchange Rooms (/r/[id])",
    title: "Bi-directional client handoff rooms",
    description:
      "Share one #roomKey link (plus optional 2FA PIN) for multi-turn encrypted notes and 5 MiB streamed files with 5-strike auto-burn and signed shredding receipts.",
  },
  {
    badge: "Ed25519 & Audit Chains",
    title: "Signed shredding receipts & SHA-256 chains",
    description:
      "Every transfer and room purge emits an Ed25519 shredding receipt alongside SHA-256 linked user & org governance chains verifiable offline in /verify.",
  },
  {
    badge: "BYOS S3/R2 & Custom Domains",
    title: "Your storage bucket, your domain, zero keys sent",
    description:
      "Route presigned ciphertext to AES-GCM wrapped BYOS S3/R2 storage and isolate tenant portals on TXT-verified custom hostnames with branded accents.",
  },
  {
    badge: "Org Policies & Passkey PRF",
    title: "Biometric vault unlock & workspace guardrails",
    description:
      "Enforce mandatory 2FA PINs, TTL ceilings, and Burn After Viewing across your org while unlocking X25519 vault keys via Touch ID or Windows Hello WebAuthn PRF.",
  },
  {
    badge: "Bundles & RAM Previews",
    title: "Zero-ZIP bundles & Zero-Disk RAM/OPFS viewer",
    description:
      "Stream up to 50 files in sequential 5 MiB chunks, decrypt large payloads through isolated OPFS Web Workers, and inspect text, images, or PDFs in memory.",
  },
  {
    badge: "Zero-CAPTCHA PoW",
    title: "Baseline Web Worker anti-abuse gating",
    description:
      "Protect public signup, OTP requests, dropboxes, and room gates against floods using stateless SHA-256 Proof-of-Work challenges solved silently off the main thread.",
  },
  {
    badge: "API Keys, Webhooks & CLI",
    title: "Zero-knowledge automation for engineering teams",
    description:
      "Mint scoped SHA-256 API keys, receive HMAC-SHA-256 webhooks with SSRF guards and retry queues, and send/drop/burn payloads cleanly from the gateward CLI.",
  },
] as const;

export default async function HomePage() {
  const session = await getCurrentSession();

  return (
    <div className="space-y-12">
      <Card padding="lg" className="sm:p-10">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="accent" size="sm" dot>
            Zero-Knowledge Transfer &amp; Client Intake Platform
          </Badge>
          <Badge variant="neutral" size="sm">
            100% Native Web Crypto
          </Badge>
        </div>

        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-fg sm:text-4xl">
          Zero-knowledge file, bundle &amp; secret handoffs.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-fg-secondary sm:text-base">
          An ephemeral armored truck for modern teams — not a password vault or
          long-term archive. Payloads encrypt strictly in your browser with
          native Web Crypto AES-256-GCM, support zero-signup client dropboxes
          and bi-directional Exchange Rooms, and auto-shred on schedule.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href={session ? "/app" : "/signup"}
            className={buttonStyles({ variant: "primary", size: "lg" })}
          >
            {session ? "Open Workspace" : "Create Free Account"}
          </Link>
          <Link
            href="/verify"
            className={buttonStyles({
              variant: "secondary",
              size: "lg",
              className: "border-accent/40 text-accent hover:text-accent",
            })}
          >
            Inspect Crypto Live (/verify)
          </Link>
          <Link
            href="/solutions"
            className={buttonStyles({ variant: "outline", size: "lg" })}
          >
            B2B Solutions
          </Link>
          <Link
            href="/pricing"
            className={buttonStyles({ variant: "ghost", size: "lg" })}
          >
            Pricing
          </Link>
        </div>

        <dl className="mt-8 grid gap-4 border-t border-border pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-border bg-surface-subtle p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Encryption
            </dt>
            <dd className="mt-1 font-mono text-sm font-medium text-fg">
              AES-256-GCM · 5 MiB chunks
            </dd>
          </div>
          <div className="rounded-md border border-border bg-surface-subtle p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Key Transport
            </dt>
            <dd className="mt-1 font-mono text-sm font-medium text-fg">
              #fragment, Split-Key &amp; X25519
            </dd>
          </div>
          <div className="rounded-md border border-border bg-surface-subtle p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Verifiable Proof
            </dt>
            <dd className="mt-1 font-mono text-sm font-medium text-fg">
              Ed25519 + SHA-256 chains
            </dd>
          </div>
          <div className="rounded-md border border-border bg-surface-subtle p-4">
            <dt className="font-mono text-[11px] text-muted uppercase">
              Vault &amp; Quorum
            </dt>
            <dd className="mt-1 font-mono text-sm font-medium text-fg">
              Passkey PRF &amp; GF(256) Shamir
            </dd>
          </div>
        </dl>
      </Card>

      <section aria-labelledby="how-it-works-heading" className="space-y-4">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Zero-Knowledge Architecture
          </p>
          <h2
            id="how-it-works-heading"
            className="mt-1 text-xl font-semibold text-fg sm:text-2xl"
          >
            Client-encrypted delivery in three verifiable stages
          </h2>
        </div>

        <ArchitectureDiagram />
      </section>

      <section aria-labelledby="capabilities-heading" className="space-y-4">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Full-Stack Security Workspace
          </p>
          <h2
            id="capabilities-heading"
            className="mt-1 text-xl font-semibold text-fg sm:text-2xl"
          >
            Built for teams that refuse to trust server-side plaintext
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((cap) => (
            <Card key={cap.badge} padding="md" className="flex flex-col">
              <div>
                <Badge variant="accent" size="sm">
                  {cap.badge}
                </Badge>
                <h3 className="mt-3 text-base font-semibold text-fg">
                  {cap.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-fg-secondary">
                  {cap.description}
                </p>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <Card
        padding="lg"
        className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center"
      >
        <div>
          <h2 className="text-base font-semibold text-fg">
            Don&apos;t take zero-knowledge claims on faith — verify them live
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
            Test AES-256-GCM framing, flip 1 byte to trigger AEAD rejection, split
            M-of-N GF(256) Shamir shares, or verify Ed25519 receipts and
            SHA-256 audit chains offline in your browser.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <Link
            href="/verify"
            className={buttonStyles({ variant: "secondary", size: "sm" })}
          >
            Open /verify Lab
          </Link>
          <Link
            href="/security"
            className={buttonStyles({ variant: "outline", size: "sm" })}
          >
            Read /security
          </Link>
          <Link
            href={session ? "/app/send" : "/signup"}
            className={buttonStyles({ variant: "primary", size: "sm" })}
          >
            {session ? "Send Transfer" : "Get Started"}
          </Link>
        </div>
      </Card>
    </div>
  );
}
