"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { SignOutButton } from "@/components/app/SignOutButton";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import type { PlanTier } from "@/lib/entitlements/plans";

const WORKSPACE_NAV_ITEMS = [
  { href: "/app", label: "Dashboard", exact: true },
  { href: "/app/send", label: "Send Transfer", exact: false },
  { href: "/app/dropboxes", label: "Dropboxes", exact: false },
  { href: "/app/rooms", label: "Rooms", exact: false },
  { href: "/app/contacts", label: "Contacts", exact: false },
  { href: "/app/team", label: "Team", exact: false },
] as const;

const GOVERNANCE_NAV_ITEMS = [
  { href: "/app/audit", label: "Audit Log", exact: false },
  { href: "/app/developer", label: "Developer", exact: false },
  { href: "/app/settings", label: "Settings", exact: false },
  { href: "/app/billing", label: "Billing & Plan", exact: false },
] as const;

interface VaultStatusPillProps {
  compact?: boolean;
}

export function VaultStatusPill({ compact = false }: VaultStatusPillProps) {
  const {
    isUnlocked,
    canUnlockWithPassword,
    canUnlockWithPasskeyPrf,
    openUnlockModal,
    lockKeys,
  } = useVaultKey();

  if (isUnlocked) {
    return (
      <button
        type="button"
        onClick={lockKeys}
        className="inline-flex items-center gap-2 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1.5 font-mono text-[11px] font-medium text-accent transition-colors hover:border-warning/60 hover:bg-warning/10 hover:text-warning focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-accent"
        />
        <span>{compact ? "Lock Keys" : "Vault Unlocked · Lock Keys"}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={openUnlockModal}
      disabled={!canUnlockWithPassword && !canUnlockWithPasskeyPrf}
      className="inline-flex items-center gap-2 rounded-md border border-border bg-elevated px-2.5 py-1.5 font-mono text-[11px] font-medium text-zinc-200 transition-colors hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-muted" />
      <span>{compact ? "Unlock Vault" : "Vault Locked · Unlock"}</span>
    </button>
  );
}

interface AppNavProps {
  userEmail: string;
  planTier: PlanTier;
}

export function AppNav({ userEmail, planTier }: AppNavProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  function isActiveRoute(href: string, exact: boolean): boolean {
    if (exact) {
      return pathname === href;
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  function renderNavGroup(
    heading: string,
    items: readonly { href: string; label: string; exact: boolean }[],
    onNavigate?: () => void,
  ) {
    return (
      <div className="space-y-1">
        <p className="px-2.5 font-mono text-[10px] tracking-widest text-muted uppercase">
          {heading}
        </p>
        {items.map((item) => {
          const active = isActiveRoute(item.href, item.exact);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              onClick={onNavigate}
              className={`flex items-center justify-between rounded-md border px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${active
                ? "border-accent/40 bg-accent/10 text-accent"
                : "border-transparent text-zinc-300 hover:border-border hover:bg-elevated hover:text-zinc-100"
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
      </div>
    );
  }

  return (
    <>
      {/* Desktop Left Sidebar Rail */}
      <aside className="hidden md:flex md:w-60 md:shrink-0 md:flex-col md:justify-between md:border-r md:border-border md:bg-surface">
        <div className="space-y-6 p-4">
          <Link
            href="/"
            className="flex items-center gap-3 rounded-md px-2 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
            />
            <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
              Gateward
            </span>
          </Link>

          <nav aria-label="Workspace navigation" className="space-y-5">
            {renderNavGroup("Workspace", WORKSPACE_NAV_ITEMS)}
            {renderNavGroup("Governance", GOVERNANCE_NAV_ITEMS)}
          </nav>
        </div>

        <div className="space-y-3 border-t border-border p-4">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[10px] tracking-widest text-muted uppercase">
                Signed In
              </p>
              <Link
                href="/app/billing"
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${planTier === "free"
                  ? "border-border bg-elevated text-zinc-300"
                  : "border-accent/40 bg-accent/10 text-accent"
                  }`}
              >
                {planTier}
              </Link>
            </div>
            <p className="mt-0.5 truncate font-mono text-xs text-zinc-200">
              {userEmail}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2">
            <SignOutButton />
            <Link
              href="/security"
              className="font-mono text-[11px] text-muted hover:text-zinc-200"
            >
              Security
            </Link>
          </div>
        </div>
      </aside>

      {/* Mobile Header + Slide-Out Drawer */}
      <div className="border-b border-border bg-surface md:hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-expanded={mobileOpen}
              aria-controls="mobile-app-nav"
              onClick={() => setMobileOpen((prev) => !prev)}
              className="rounded-md border border-border bg-elevated px-2.5 py-1.5 font-mono text-xs text-zinc-200 hover:border-accent/60 hover:text-accent"
            >
              {mobileOpen ? "Close" : "Menu"}
            </button>
            <Link href="/app" className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full bg-accent"
              />
              <span className="font-mono text-xs font-semibold tracking-wider text-zinc-100 uppercase">
                Gateward
              </span>
            </Link>
          </div>

          <VaultStatusPill compact />
        </div>

        {mobileOpen && (
          <div
            id="mobile-app-nav"
            className="space-y-5 border-t border-border bg-surface px-4 py-4"
          >
            <nav aria-label="Mobile app navigation" className="space-y-4">
              {renderNavGroup("Workspace", WORKSPACE_NAV_ITEMS, () =>
                setMobileOpen(false),
              )}
              {renderNavGroup("Governance", GOVERNANCE_NAV_ITEMS, () =>
                setMobileOpen(false),
              )}
            </nav>

            <div className="flex items-center justify-between border-t border-border pt-3">
              <span className="max-w-44 truncate font-mono text-xs text-muted">
                {userEmail}
              </span>
              <SignOutButton />
            </div>
          </div>
        )}
      </div>
    </>
  );
}
