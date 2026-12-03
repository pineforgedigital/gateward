import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, ShieldIcon } from "@/components/ui";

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
        className={`mx-auto flex w-full ${containerWidth} flex-wrap items-center justify-between gap-3 pb-2`}
      >
        <div className="flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-2xs">
              <ShieldIcon className="h-3.5 w-3.5" />
            </span>
            <span className="font-display text-base font-semibold tracking-tight text-fg">
              Gateward
            </span>
          </Link>
          <Badge variant="accent" size="sm" className="hidden sm:inline-flex">
            Zero-knowledge
          </Badge>
        </div>

        <Link
          href={secondaryLinkHref}
          className="text-xs font-medium text-accent transition-colors hover:text-accent-hover"
        >
          {secondaryLinkLabel}
        </Link>
      </header>

      <main className={`mx-auto my-8 w-full ${containerWidth} sm:my-10`}>
        {children}
      </main>

      <footer
        className={`mx-auto flex w-full ${containerWidth} flex-wrap items-center justify-between gap-3 border-t border-border/80 pt-5 text-xs text-muted`}
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 text-accent" />
          <span>Gateward — A Pineforge Digital product</span>
        </span>
        <nav
          aria-label="Legal and security links"
          className="flex flex-wrap items-center gap-4 text-xs"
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
          <Link href="/legal/acceptable-use" className="hover:text-fg">
            Acceptable Use
          </Link>
        </nav>
      </footer>
    </div>
  );
}
