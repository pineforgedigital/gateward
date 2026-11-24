"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useVaultKey } from "@/components/app/VaultKeyProvider";

const NAV_ITEMS = [
  { href: "/app", label: "Dashboard", exact: true },
  { href: "/app/send", label: "Send", exact: false },
  { href: "/app/dropboxes", label: "Dropboxes", exact: false },
  { href: "/app/contacts", label: "Contacts", exact: false },
  { href: "/app/audit", label: "Audit Log", exact: false },
  { href: "/app/settings", label: "Settings", exact: false },
] as const;

export function AppNav() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { isUnlocked, lockKeys } = useVaultKey();

  function isActiveRoute(href: string, exact: boolean): boolean {
    if (exact) {
      return pathname === href;
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <div className="relative">
      <nav aria-label="App navigation" className="hidden items-center gap-1.5 md:flex">
        {NAV_ITEMS.map((item) => {
          const active = isActiveRoute(item.href, item.exact);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                active
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-transparent text-zinc-300 hover:border-border hover:bg-elevated hover:text-zinc-100"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
        {isUnlocked && (
          <button
            type="button"
            onClick={lockKeys}
            className="ml-1 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-[11px] font-medium text-accent transition-colors hover:border-warning/60 hover:bg-warning/10 hover:text-warning"
          >
            Lock Keys
          </button>
        )}
      </nav>

      <div className="md:hidden">
        <button
          type="button"
          aria-expanded={mobileOpen}
          aria-controls="mobile-app-nav"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="rounded-md border border-border bg-elevated px-3 py-1.5 font-mono text-xs text-zinc-200 hover:border-accent/60 hover:text-accent"
        >
          {mobileOpen ? "Close Menu" : "Menu"}
        </button>

        {mobileOpen && (
          <nav
            id="mobile-app-nav"
            aria-label="Mobile app navigation"
            className="absolute left-0 z-20 mt-2 flex w-48 flex-col gap-1 rounded-md border border-border bg-surface p-2 shadow-lg"
          >
            {NAV_ITEMS.map((item) => {
              const active = isActiveRoute(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`rounded px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-accent/15 text-accent"
                      : "text-zinc-300 hover:bg-elevated hover:text-zinc-100"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
            {isUnlocked && (
              <button
                type="button"
                onClick={() => {
                  lockKeys();
                  setMobileOpen(false);
                }}
                className="mt-1 rounded border border-accent/40 bg-accent/10 px-3 py-2 text-left font-mono text-xs font-medium text-accent transition-colors hover:border-warning/60 hover:bg-warning/10 hover:text-warning"
              >
                Lock Keys
              </button>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
