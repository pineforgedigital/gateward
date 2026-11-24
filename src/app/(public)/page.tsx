import Link from "next/link";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const THREE_STEPS = [
  {
    step: "01",
    title: "Encrypt Locally in RAM",
    description:
      "Your browser generates a 256-bit Master Transfer Key via native Web Crypto, packs single files or multi-file bundles in 5 MiB AES-256-GCM chunks, and wraps KEK-protected workspace labels locally.",
  },
  {
    step: "02",
    title: "Deliver via Split-Key or X25519",
    description:
      "Choose an accountless #fragment link, Split-Key Email Delivery (with 6-digit OTP + 15s Undo-Send), Verified Contact Drops, or branded multi-recipient Team Dropboxes.",
  },
  {
    step: "03",
    title: "Preview, Shred & Audit",
    description:
      "Inspect images, text, and PDFs via Zero-Disk RAM Previews, auto-burn within 1 hour to 7 days max, trigger the Kill Switch anytime, and verify every SHA-256 hash-chained audit event.",
  },
] as const;

const CAPABILITIES = [
  {
    badge: "Split-Key Email + Undo-Send",
    title: "Two-Key Turn email delivery with 6-digit OTP",
    description:
      "Your link carries only #KeyA while KeyB rests on Gateward until the recipient confirms a single-use 6-digit OTP—plus a 15-second Undo-Send buffer before email dispatch.",
  },
  {
    badge: "Multi-File & RAM Previews",
    title: "Zero-ZIP encrypted bundles & Zero-Disk inspector",
    description:
      "Stream up to 50 files in sequential 5 MiB AES-GCM chunks without loading full files into memory, and preview images, PDFs, or text in isolated Blob frames before downloading.",
  },
  {
    badge: "Team Dropboxes & RBAC",
    title: "Multi-recipient X25519 intake portals for firms",
    description:
      "Create organizations with Owner/Admin/Member roles. External /u/[id] uploaders wrap keys independently for every active teammate, and revoked members lose access immediately.",
  },
  {
    badge: "Tamper-Evident Audit Chain",
    title: "Per-user SHA-256 linked event ledger",
    description:
      "Every creation, reveal, download, PIN failure, burn, and purge links into a serialized SHA-256 hash chain verifiable in your browser or offline in /verify.",
  },
  {
    badge: "Passkey PRF Unlock",
    title: "One-tap Touch ID / Windows Hello vault access",
    description:
      "Bind your X25519 identity key and KEK to WebAuthn PRF hardware secrets so biometric verification unlocks inbound drops and encrypted labels with zero storage persistence.",
  },
  {
    badge: "Verified Contacts & 2FA PINs",
    title: "Out-of-band fingerprints & 5-strike auto-burn",
    description:
      "Verify coworker X25519 SHA-256 fingerprints for direct inbox drops, or attach optional 600k PBKDF2 passcodes that shred S3 chunks after 5 wrong guesses.",
  },
] as const;

export default async function HomePage() {
  const session = await getCurrentSession();

  return (
    <div className="space-y-10">
      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Zero-Knowledge Transfer &amp; Client Intake Platform
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          Zero-knowledge file, bundle &amp; secret handoffs.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
          An ephemeral armored truck for modern teams — not a password vault.
          Payloads encrypt strictly in your browser with native Web Crypto
          AES-256-GCM, support zero-signup client dropboxes, and auto-shred on
          schedule while proving integrity through SHA-256 audit chains.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Link
            href={session ? "/app" : "/signup"}
            className="inline-flex items-center justify-center rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {session ? "Open Workspace" : "Create Free Account"}
          </Link>
          <Link
            href="/verify"
            className="inline-flex items-center justify-center rounded-md border border-accent/40 bg-accent/10 px-4 py-2.5 text-sm font-medium text-accent transition-colors hover:bg-accent/20"
          >
            Inspect Crypto Live (/verify)
          </Link>
          <Link
            href="/solutions"
            className="inline-flex items-center justify-center rounded-md border border-border bg-elevated px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
          >
            B2B Solutions
          </Link>
          <Link
            href="/pricing"
            className="inline-flex items-center justify-center rounded-md border border-border bg-canvas px-4 py-2.5 text-sm font-medium text-zinc-300 transition-colors hover:border-zinc-500"
          >
            Pricing
          </Link>
        </div>

        <dl className="mt-8 grid gap-4 border-t border-border pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded border border-border bg-elevated/60 p-4">
            <dt className="font-mono text-xs text-muted uppercase">
              Encryption
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              AES-256-GCM · 5 MiB chunks
            </dd>
          </div>
          <div className="rounded border border-border bg-elevated/60 p-4">
            <dt className="font-mono text-xs text-muted uppercase">
              Key Transport
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              #fragment, Split-Key &amp; X25519
            </dd>
          </div>
          <div className="rounded border border-border bg-elevated/60 p-4">
            <dt className="font-mono text-xs text-muted uppercase">
              Auditability
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              SHA-256 hash-chained log
            </dd>
          </div>
          <div className="rounded border border-border bg-elevated/60 p-4">
            <dt className="font-mono text-xs text-muted uppercase">
              Vault Unlock
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              Passkey PRF &amp; Split KDF
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="how-it-works-heading" className="space-y-4">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            How Gateward Works
          </p>
          <h2
            id="how-it-works-heading"
            className="mt-1 text-xl font-semibold text-zinc-50"
          >
            Client-encrypted delivery in three steps
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {THREE_STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-lg border border-border bg-surface p-6"
            >
              <span className="font-mono text-xs font-semibold text-accent">
                STEP {item.step}
              </span>
              <h3 className="mt-2 text-base font-semibold text-zinc-100">
                {item.title}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="capabilities-heading" className="space-y-4">
        <div>
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Full-Stack Security Workspace
          </p>
          <h2
            id="capabilities-heading"
            className="mt-1 text-xl font-semibold text-zinc-50"
          >
            Built for teams that refuse to trust server-side plaintext
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((cap) => (
            <div
              key={cap.badge}
              className="rounded-lg border border-border bg-surface p-6"
            >
              <span className="inline-block rounded border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                {cap.badge}
              </span>
              <h3 className="mt-3 text-base font-semibold text-zinc-100">
                {cap.title}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                {cap.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col items-start justify-between gap-4 rounded-lg border border-border bg-surface p-6 sm:flex-row sm:items-center sm:p-8">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">
            Don&apos;t take zero-knowledge claims on faith — verify them live
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Test Gateward&apos;s native Web Crypto AES-256-GCM framing, flip a
            byte to trigger AEAD rejection, or verify exported SHA-256 audit
            chains offline in your browser.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <Link
            href="/verify"
            className="rounded-md border border-accent/40 bg-accent/10 px-4 py-2 text-xs font-semibold text-accent transition-colors hover:bg-accent/20"
          >
            Open /verify Lab
          </Link>
          <Link
            href="/security"
            className="rounded-md border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
          >
            Read /security
          </Link>
          <Link
            href={session ? "/app/send" : "/signup"}
            className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            {session ? "Send Transfer" : "Get Started"}
          </Link>
        </div>
      </section>
    </div>
  );
}
