import Link from "next/link";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-border pb-6">
        <Link href="/" className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
            Gateward
          </span>
        </Link>
        <span className="font-mono text-xs text-muted uppercase">404</span>
      </header>

      <main className="mx-auto my-12 w-full max-w-3xl">
        <div className="rounded-lg border border-border bg-surface p-8">
          <p className="font-mono text-xs tracking-widest text-muted uppercase">
            404 · Not Found
          </p>
          <h1 className="mt-2 text-xl font-semibold text-zinc-50 sm:text-2xl">
            Page not found
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">
            The requested route does not exist or may have moved. Active magic
            links remain accessible at{" "}
            <span className="font-mono text-zinc-200">/d/&lt;id&gt;#&lt;key&gt;</span>.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
            >
              Return Home
            </Link>
            <Link
              href="/app"
              className="rounded-md border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent"
            >
              Open Dashboard
            </Link>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-3xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
