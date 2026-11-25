"use client";

import Link from "next/link";
import {
  AlertCircleIcon,
  Badge,
  Button,
  buttonStyles,
  Card,
  ThemeToggle,
} from "@/components/ui";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10 text-fg">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-border pb-6">
        <Link href="/" className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-fg uppercase">
            Gateward
          </span>
        </Link>
        <div className="flex items-center gap-3">
          <ThemeToggle compact />
          <Badge variant="danger" size="sm">
            Error Recovery
          </Badge>
        </div>
      </header>

      <main className="mx-auto my-12 w-full max-w-3xl">
        <Card variant="danger" padding="lg">
          <div className="flex items-center gap-2 font-mono text-xs tracking-widest text-danger-fg uppercase">
            <AlertCircleIcon className="h-4 w-4" />
            <span>Application Error</span>
          </div>
          <h1 className="mt-2 text-xl font-semibold text-fg sm:text-2xl">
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
          </div>
        </Card>
      </main>

      <footer className="mx-auto w-full max-w-3xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
