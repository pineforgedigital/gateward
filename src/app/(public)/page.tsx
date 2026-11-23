import Link from "next/link";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getCurrentSession();

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between border-b border-border pb-6">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
            Gateward
          </span>
        </div>

        <nav className="flex items-center gap-3">
          {session ? (
            <Link
              href="/app/send"
              className="rounded-md border border-border bg-elevated px-3.5 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-accent/60 hover:text-accent"
            >
              Open App
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-zinc-50"
              >
                Sign In
              </Link>
              <Link
                href="/signup"
                className="rounded-md border border-border bg-elevated px-3.5 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-accent/60 hover:text-accent"
              >
                Create Account
              </Link>
            </>
          )}
        </nav>
      </header>

      <main className="mx-auto my-16 w-full max-w-4xl">
        <div className="rounded-lg border border-border bg-surface p-8 sm:p-10">
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Zero-Knowledge Transfer Platform
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
            Ephemeral, client-side encrypted handoffs.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-400 sm:text-base">
            Payloads are encrypted locally in your browser using native Web
            Crypto AES-256-GCM before a single byte leaves your device. Keys
            never reach Gateward servers.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-4">
            <Link
              href={session ? "/app/send" : "/signup"}
              className="inline-flex items-center justify-center rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {session ? "Create Encrypted Transfer" : "Create Account"}
            </Link>
            <span className="font-mono text-xs text-muted">
              No recipient account required
            </span>
          </div>

          <dl className="mt-8 grid gap-4 border-t border-border pt-6 sm:grid-cols-3">
            <div className="rounded border border-border bg-elevated/60 p-4">
              <dt className="font-mono text-xs text-muted uppercase">
                Encryption
              </dt>
              <dd className="mt-1 font-mono text-sm text-zinc-100">
                AES-256-GCM (5 MiB chunks)
              </dd>
            </div>
            <div className="rounded border border-border bg-elevated/60 p-4">
              <dt className="font-mono text-xs text-muted uppercase">
                Default TTL
              </dt>
              <dd className="mt-1 font-mono text-sm text-zinc-100">
                24 hours (7d hard ceiling)
              </dd>
            </div>
            <div className="rounded border border-border bg-elevated/60 p-4">
              <dt className="font-mono text-xs text-muted uppercase">
                Key Transport
              </dt>
              <dd className="mt-1 font-mono text-sm text-zinc-100">
                URL #fragment only
              </dd>
            </div>
          </dl>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-4xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
