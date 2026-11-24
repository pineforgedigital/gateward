import Link from "next/link";

interface PublicHeaderProps {
  isAuthenticated: boolean;
}

export function PublicHeader({ isAuthenticated }: PublicHeaderProps) {
  return (
    <header className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
      <Link href="/" className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
        />
        <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
          Gateward
        </span>
      </Link>

      <nav
        aria-label="Public navigation"
        className="flex flex-wrap items-center gap-2 sm:gap-3"
      >
        <Link
          href="/solutions"
          className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-zinc-50"
        >
          Solutions
        </Link>
        <Link
          href="/verify"
          className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-accent"
        >
          Verify Lab
        </Link>
        <Link
          href="/security"
          className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-zinc-50"
        >
          Security
        </Link>
        <Link
          href="/pricing"
          className="rounded-md px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-zinc-50"
        >
          Pricing
        </Link>

        {isAuthenticated ? (
          <Link
            href="/app"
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
  );
}
