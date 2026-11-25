import Link from "next/link";
import { Badge, buttonStyles, Card, ThemeToggle } from "@/components/ui";

export default function NotFoundPage() {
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
          <Badge variant="neutral" size="sm">
            404
          </Badge>
        </div>
      </header>

      <main className="mx-auto my-12 w-full max-w-3xl">
        <Card variant="default" padding="lg">
          <p className="font-mono text-xs tracking-widest text-muted uppercase">
            404 · Not Found
          </p>
          <h1 className="mt-2 text-xl font-semibold text-fg sm:text-2xl">
            Page not found
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
            The requested route does not exist or may have moved. Active magic
            links remain accessible at{" "}
            <span className="font-mono text-fg">/d/&lt;id&gt;#&lt;key&gt;</span>.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className={buttonStyles({ variant: "primary", size: "sm" })}
            >
              Return Home
            </Link>
            <Link
              href="/app"
              className={buttonStyles({ variant: "secondary", size: "sm" })}
            >
              Open Dashboard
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
