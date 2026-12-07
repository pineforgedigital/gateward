import Link from "next/link";
import type { ReactNode } from "react";
import { ShieldIcon } from "@/components/ui";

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
    <div className="flex min-h-screen flex-col justify-between bg-warm-canvas gw-hero-backdrop px-4 py-8 text-fg sm:px-6 sm:py-10">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg focus:shadow-lg"
      >
        Skip to main content
      </a>

      <header
        className={`mx-auto flex w-full ${containerWidth} flex-wrap items-center justify-between gap-3 pb-2`}
      >
        <div className="flex items-center gap-3">
          <Link href="/" className="group flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-2xs transition-transform duration-150 group-hover:scale-105">
              <ShieldIcon className="h-3.5 w-3.5" />
            </span>
            <span className="font-display text-base font-semibold tracking-tight text-fg">
              Gateward
            </span>
          </Link>
          <span className="hidden items-center gap-1.5 rounded-full border border-sage/20 bg-sage-soft px-2.5 py-0.5 text-[11px] font-medium text-sage-fg sm:inline-flex">
            <ShieldIcon className="h-3 w-3" />
            <span>Zero-knowledge</span>
          </span>
        </div>

        <Link
          href={secondaryLinkHref}
          className="text-xs font-medium text-accent transition-colors hover:text-accent-hover"
        >
          {secondaryLinkLabel}
        </Link>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={`gw-animate-in mx-auto my-8 w-full ${containerWidth} focus:outline-none sm:my-10`}
      >
        {children}
      </main>

      <footer
        className={`mx-auto flex w-full ${containerWidth} flex-wrap items-center justify-between gap-3 border-t border-warm-border/80 pt-5 text-xs text-muted`}
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 text-sage" />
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
