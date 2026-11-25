import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, ShieldIcon, ThemeToggle } from "@/components/ui";

export interface AuthShellProps {
  secondaryLinkHref: string;
  secondaryLinkLabel: string;
  maxWidth?: "md" | "lg";
  children: ReactNode;
}

export function AuthShell({
  secondaryLinkHref,
  secondaryLinkLabel,
  maxWidth = "md",
  children,
}: AuthShellProps) {
  const containerWidth = maxWidth === "lg" ? "max-w-2xl" : "max-w-lg";

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-4 py-8 text-fg sm:px-6 sm:py-10">
      <header
        className={`mx-auto flex w-full ${containerWidth} flex-wrap items-center justify-between gap-3 border-b border-border pb-5`}
      >
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
            />
            <span className="font-mono text-sm font-semibold tracking-wider text-fg uppercase">
              Gateward
            </span>
          </Link>
          <Badge variant="neutral" size="sm" className="hidden sm:inline-flex">
            Zero-Knowledge
          </Badge>
        </div>

        <div className="flex items-center gap-3">
          <ThemeToggle compact />
          <Link
            href={secondaryLinkHref}
            className="font-mono text-xs font-medium tracking-wider text-muted uppercase transition-colors hover:text-accent"
          >
            {secondaryLinkLabel}
          </Link>
        </div>
      </header>

      <main className={`mx-auto my-8 w-full ${containerWidth} sm:my-10`}>
        {children}
      </main>

      <footer
        className={`mx-auto flex w-full ${containerWidth} flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-muted`}
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 text-accent" />
          <span>Gateward — A Pineforge Digital product</span>
        </span>
        <nav
          aria-label="Legal and security links"
          className="flex flex-wrap items-center gap-3 font-mono text-[11px]"
        >
          <Link href="/security" className="hover:text-fg">
            Security
          </Link>
          <Link href="/legal/terms" className="hover:text-fg">
            Terms
          </Link>
          <Link href="/legal/privacy" className="hover:text-fg">
            Privacy
          </Link>
        </nav>
      </footer>
    </div>
  );
}
