"use client";

import Link from "next/link";
import {
  AlertCircleIcon,
  Badge,
  Button,
  buttonStyles,
  Card,
  GatewardLogo,
} from "@/components/ui";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="gw-hero-wash flex min-h-screen flex-col justify-between bg-canvas px-6 py-10 text-fg">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-border pb-6">
        <Link href="/" className="flex items-center gap-2.5">
          <GatewardLogo className="h-7 w-7 shrink-0" />
          <span className="font-display text-base font-semibold tracking-tight text-fg">
            Gateward
          </span>
        </Link>
        <Badge variant="danger" size="sm">
          Error recovery
        </Badge>
      </header>

      <main className="mx-auto my-12 w-full max-w-3xl">
        <Card variant="danger" padding="lg" className="border-t-2 border-t-danger gw-shadow-hero">
          <div className="flex items-center gap-2 text-xs font-medium text-danger-fg">
            <AlertCircleIcon className="h-4 w-4" />
            <span>Application error</span>
          </div>
          <h1 className="mt-2 font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
            Something went wrong
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
            An unexpected interruption occurred while rendering this view. No
            plaintext keys or secrets were transmitted to the server.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button type="button" variant="primary" size="sm" onClick={reset}>
              Try Again
            </Button>
            <Link
              href="/"
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              Return Home
            </Link>
            <Link
              href="/help"
              className={buttonStyles({ variant: "ghost", size: "sm" })}
            >
              Help Center
            </Link>
          </div>
        </Card>
      </main>

      <footer className="mx-auto w-full max-w-3xl border-t border-border pt-6 text-xs text-muted">
        Gateward by Pineforge Digital LLC
      </footer>
    </div>
  );
}
