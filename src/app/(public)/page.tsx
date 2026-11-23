import Link from "next/link";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const THREE_STEPS = [
  {
    step: "01",
    title: "Encrypt Locally",
    description:
      "Your browser generates a fresh 256-bit Master Transfer Key via Web Crypto and encrypts files or secrets in 5 MiB AES-256-GCM chunks before upload.",
  },
  {
    step: "02",
    title: "Share Link or Request",
    description:
      "Send a #fragment magic link (with optional 2FA PIN), share a /u/[id] client file-request link, or drop directly into a verified contact's X25519 inbox.",
  },
  {
    step: "03",
    title: "Auto-Burn & Audit",
    description:
      "Payloads self-destruct on first view or within 1 hour to 7 days max. Trigger the manual Kill Switch anytime and inspect salted-IP audit events.",
  },
] as const;

const CAPABILITIES = [
  {
    badge: "Outbound Magic Links",
    title: "Accountless #fragment reveal with bot-proof burn",
    description:
      "Link-preview scanners cannot burn your secret on GET. Optional 2FA PINs derive a client-side key mixed into HKDF and auto-burn storage after 5 failed attempts.",
  },
  {
    badge: "Inbound Dropboxes",
    title: "Request encrypted client files with zero signup",
    description:
      "Generate reusable /u/[id] portals with size and submission caps. Client browsers encrypt uploads directly to your X25519 public key.",
  },
  {
    badge: "Verified Contacts",
    title: "Account-to-account drops with SHA-256 fingerprints",
    description:
      "Pair with recurring coworkers or partners, verify X25519 key fingerprints out-of-band, and exchange direct drops without pasting #fragment URLs.",
  },
  {
    badge: "B2B Controls & Branding",
    title: "Custom client portals & tamper-evident logs",
    description:
      "Display your organization's name, verified raster logo, and accent color on active /d/[id] and /u/[id] pages alongside passkey-ready sender accounts.",
  },
] as const;

export default async function HomePage() {
  const session = await getCurrentSession();

  return (
    <div className="space-y-10">
      <section className="rounded-lg border border-border bg-surface p-8 sm:p-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Zero-Knowledge Transfer Platform
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          Zero-knowledge file &amp; secret handoffs.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
          An ephemeral armored truck — not a password vault. Payloads are
          encrypted locally in your browser with native Web Crypto AES-256-GCM
          and guaranteed to auto-expire, while recipients never need an account.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-4">
          <Link
            href={session ? "/app" : "/signup"}
            className="inline-flex items-center justify-center rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {session ? "Open Dashboard" : "Create Account"}
          </Link>
          <Link
            href="/security"
            className="inline-flex items-center justify-center rounded-md border border-border bg-elevated px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
          >
            Security Architecture
          </Link>
          <span className="font-mono text-xs text-muted">
            No recipient account required
          </span>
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
              Default TTL
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              24 hours · 7d ceiling
            </dd>
          </div>
          <div className="rounded border border-border bg-elevated/60 p-4">
            <dt className="font-mono text-xs text-muted uppercase">
              Key Transport
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              #fragment &amp; X25519
            </dd>
          </div>
          <div className="rounded border border-border bg-elevated/60 p-4">
            <dt className="font-mono text-xs text-muted uppercase">
              Sender Auth
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              Passkeys &amp; Split KDF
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
            Built For B2B Handoffs
          </p>
          <h2
            id="capabilities-heading"
            className="mt-1 text-xl font-semibold text-zinc-50"
          >
            End-to-end encrypted workflows without client onboarding
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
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
            Verify the threat model before sending your first transfer
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Inspect our native Web Crypto primitives, nonce CSP rules, and
            honest out-of-scope boundaries.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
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
