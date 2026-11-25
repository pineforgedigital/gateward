"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  ArrowRightIcon,
  buttonStyles,
  Drawer,
  MenuIcon,
  ThemeToggle,
} from "@/components/ui";

const PUBLIC_NAV_LINKS = [
  { href: "/solutions", label: "Solutions" },
  { href: "/security", label: "Security" },
  { href: "/verify", label: "Verify Lab" },
  { href: "/pricing", label: "Pricing" },
] as const;

interface PublicHeaderProps {
  isAuthenticated: boolean;
}

export function PublicHeader({ isAuthenticated }: PublicHeaderProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-canvas/90 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
            />
            <span className="font-mono text-sm font-semibold tracking-wider text-fg uppercase">
              Gateward
            </span>
          </Link>

          <nav
            aria-label="Public navigation"
            className="hidden items-center gap-1 md:flex"
          >
            {PUBLIC_NAV_LINKS.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-accent/10 text-accent"
                      : "text-fg-secondary hover:bg-elevated hover:text-fg"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-2.5 md:flex">
            <ThemeToggle compact />
            {isAuthenticated ? (
              <Link
                href="/app"
                className={buttonStyles({ variant: "primary", size: "sm" })}
              >
                <span>Open Workspace</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className={buttonStyles({ variant: "ghost", size: "sm" })}
                >
                  Sign In
                </Link>
                <Link
                  href="/signup"
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  Start Free
                </Link>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <ThemeToggle compact />
            <button
              type="button"
              aria-expanded={mobileOpen}
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-elevated text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              <MenuIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <Drawer
        isOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="right"
        eyebrow="Navigation"
        title="Gateward"
        footer={
          <div className="flex flex-col gap-2">
            {isAuthenticated ? (
              <Link
                href="/app"
                onClick={() => setMobileOpen(false)}
                className={buttonStyles({
                  variant: "primary",
                  size: "md",
                  fullWidth: true,
                })}
              >
                Open Workspace
              </Link>
            ) : (
              <>
                <Link
                  href="/signup"
                  onClick={() => setMobileOpen(false)}
                  className={buttonStyles({
                    variant: "primary",
                    size: "md",
                    fullWidth: true,
                  })}
                >
                  Create Free Account
                </Link>
                <Link
                  href="/login"
                  onClick={() => setMobileOpen(false)}
                  className={buttonStyles({
                    variant: "secondary",
                    size: "md",
                    fullWidth: true,
                  })}
                >
                  Sign In
                </Link>
              </>
            )}
          </div>
        }
      >
        <nav aria-label="Mobile navigation" className="space-y-1.5">
          {PUBLIC_NAV_LINKS.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between rounded-md border px-3 py-2.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-accent/40 bg-accent/10 text-accent"
                    : "border-transparent text-fg-secondary hover:border-border hover:bg-elevated hover:text-fg"
                }`}
              >
                <span>{item.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-accent"
                  />
                )}
              </Link>
            );
          })}
        </nav>
      </Drawer>
    </>
  );
}
