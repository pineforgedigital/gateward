"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  ArrowRightIcon,
  buttonStyles,
  Drawer,
  MenuIcon,
  ShieldIcon,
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
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-2xs">
              <ShieldIcon className="h-3.5 w-3.5" />
            </span>
            <span className="font-display text-base font-semibold tracking-tight text-fg">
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
                  className={`relative rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-accent-soft/75 text-accent"
                      : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                  }`}
                >
                  <span>{item.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-accent"
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-2 md:flex">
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
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  Start free
                </Link>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              type="button"
              aria-expanded={mobileOpen}
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:text-fg"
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
                  Sign in
                </Link>
              </>
            )}
          </div>
        }
      >
        <nav aria-label="Mobile navigation" className="space-y-1">
          {PUBLIC_NAV_LINKS.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-accent-soft text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </Drawer>
    </>
  );
}
