import Link from "next/link";
import { Badge, buttonStyles, Card, GatewardLogo } from "@/components/ui";

export default function NotFoundPage() {
  return (
    <div className="gw-hero-wash flex min-h-screen flex-col justify-between bg-canvas px-6 py-10 text-fg">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-border pb-6">
        <Link href="/" className="flex items-center gap-2.5">
          <GatewardLogo className="h-7 w-7 shrink-0" />
          <span className="font-display text-base font-semibold tracking-tight text-fg">
            Gateward
          </span>
        </Link>
        <Badge variant="neutral" size="sm">
          404
        </Badge>
      </header>

      <main className="mx-auto my-12 w-full max-w-3xl">
        <Card variant="default" padding="lg" className="border-t-2 border-t-accent gw-shadow-hero">
          <p className="text-xs font-medium text-muted tabular-nums">404 Not found</p>
          <h1 className="mt-2 font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
            Page not found
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
            The requested page does not exist or may have moved. Active private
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
              Open Workspace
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
