"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { SignOutButton } from "@/components/app/SignOutButton";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import {
  Badge,
  BuildingIcon,
  buttonStyles,
  CodeIcon,
  CreditCardIcon,
  Drawer,
  FileCheckIcon,
  FingerprintIcon,
  InboxIcon,
  LayoutDashboardIcon,
  LockIcon,
  MenuIcon,
  MessageSquareLockIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SendIcon,
  SettingsIcon,
  ThemeToggle,
  UnlockIcon,
  UsersIcon,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import {
  buildPreferenceCookieString,
  SIDEBAR_COOKIE_NAME,
  type SidebarPreference,
} from "@/lib/ui/theme";

interface NavItem {
  href: string;
  label: string;
  exact: boolean;
  icon: (className: string) => ReactNode;
}

const CORE_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app",
    label: "Overview",
    exact: true,
    icon: (cls) => <LayoutDashboardIcon className={cls} />,
  },
  {
    href: "/app/send",
    label: "New Transfer",
    exact: false,
    icon: (cls) => <SendIcon className={cls} />,
  },
  {
    href: "/app/dropboxes",
    label: "Dropboxes",
    exact: false,
    icon: (cls) => <InboxIcon className={cls} />,
  },
  {
    href: "/app/rooms",
    label: "Exchange Rooms",
    exact: false,
    icon: (cls) => <MessageSquareLockIcon className={cls} />,
  },
  {
    href: "/app/contacts",
    label: "Contacts",
    exact: false,
    icon: (cls) => <UsersIcon className={cls} />,
  },
];

const GOVERNANCE_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app/team",
    label: "Team",
    exact: false,
    icon: (cls) => <BuildingIcon className={cls} />,
  },
  {
    href: "/app/audit",
    label: "Audit & Receipts",
    exact: false,
    icon: (cls) => <FileCheckIcon className={cls} />,
  },
  {
    href: "/app/developer",
    label: "Developer",
    exact: false,
    icon: (cls) => <CodeIcon className={cls} />,
  },
];

const ACCOUNT_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app/settings",
    label: "Settings",
    exact: false,
    icon: (cls) => <SettingsIcon className={cls} />,
  },
  {
    href: "/app/billing",
    label: "Billing",
    exact: false,
    icon: (cls) => <CreditCardIcon className={cls} />,
  },
];

const ALL_NAV_ITEMS: readonly NavItem[] = [
  ...CORE_NAV_ITEMS,
  ...GOVERNANCE_NAV_ITEMS,
  ...ACCOUNT_NAV_ITEMS,
];

function isActiveRoute(pathname: string, href: string, exact: boolean): boolean {
  if (exact) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function getSectionLabel(pathname: string): string {
  const matched = ALL_NAV_ITEMS.find((item) =>
    isActiveRoute(pathname, item.href, item.exact),
  );
  return matched?.label ?? "Workspace";
}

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
        title="Click to wipe decrypted keys from browser RAM"
        className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1.5 font-mono text-[11px] font-medium text-accent transition-colors hover:border-warning/60 hover:bg-warning/10 hover:text-warning-fg"
      >
        <UnlockIcon className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? "Lock Keys" : "Vault Unlocked · Lock"}</span>
      </button>
    );
  }

  const canUnlock = canUnlockWithPassword || canUnlockWithPasskeyPrf;

  return (
    <button
      type="button"
      onClick={openUnlockModal}
      disabled={!canUnlock}
      title={
        canUnlockWithPasskeyPrf
          ? "Unlock workspace keys with Passkey PRF or password"
          : "Unlock workspace keys in browser RAM"
      }
      className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-elevated px-2.5 py-1.5 font-mono text-[11px] font-medium text-fg-secondary transition-colors hover:border-accent/60 hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      {canUnlockWithPasskeyPrf ? (
        <FingerprintIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
      ) : (
        <LockIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
      )}
      <span>
        {compact
          ? canUnlockWithPasskeyPrf
            ? "Passkey PRF"
            : "Unlock"
          : canUnlockWithPasskeyPrf
            ? "Vault Locked · Passkey PRF"
            : "Vault Locked · Unlock"}
      </span>
    </button>
  );
}

interface AppShellProps {
  userEmail: string;
  planTier: PlanTier;
  initialSidebar?: SidebarPreference;
  children: ReactNode;
}

export function AppShell({
  userEmail,
  planTier,
  initialSidebar = "expanded",
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarPref, setSidebarPref] =
    useState<SidebarPreference>(initialSidebar);

  const collapsed = sidebarPref === "collapsed";
  const currentSection = getSectionLabel(pathname);

  function toggleSidebar() {
    const next: SidebarPreference =
      sidebarPref === "collapsed" ? "expanded" : "collapsed";
    setSidebarPref(next);
    if (typeof document !== "undefined") {
      const isHttps =
        typeof window !== "undefined" && window.location.protocol === "https:";
      document.cookie = buildPreferenceCookieString(
        SIDEBAR_COOKIE_NAME,
        next,
        isHttps,
      );
    }
  }

  function renderNavGroup(
    heading: string,
    items: readonly NavItem[],
    isCompactRail: boolean,
    onNavigate?: () => void,
  ) {
    return (
      <div className="space-y-1">
        {!isCompactRail && (
          <p className="px-2.5 font-mono text-[10px] font-medium tracking-widest text-muted uppercase">
            {heading}
          </p>
        )}
        {items.map((item) => {
          const active = isActiveRoute(pathname, item.href, item.exact);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              title={isCompactRail ? item.label : undefined}
              onClick={onNavigate}
              className={`flex items-center rounded-md border text-xs font-medium transition-colors ${
                isCompactRail
                  ? "justify-center px-2 py-2"
                  : "justify-between gap-2.5 px-2.5 py-2"
              } ${
                active
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-transparent text-fg-secondary hover:border-border hover:bg-elevated hover:text-fg"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {item.icon("h-4 w-4 shrink-0")}
                {!isCompactRail && (
                  <span className="truncate">{item.label}</span>
                )}
              </span>
              {!isCompactRail && active && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                />
              )}
            </Link>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-fg md:flex-row">
      {/* Desktop Left Sidebar Rail */}
      <aside
        className={`hidden md:sticky md:top-0 md:flex md:h-screen md:shrink-0 md:flex-col md:justify-between md:border-r md:border-border md:bg-surface md:transition-[width] md:duration-150 ${
          collapsed ? "md:w-16" : "md:w-64"
        }`}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3">
          <div
            className={`flex items-center ${
              collapsed ? "justify-center" : "justify-between px-1"
            } pt-1`}
          >
            <Link
              href="/"
              className="flex items-center gap-2.5 rounded-md px-1 py-1"
              title="Gateward Home"
            >
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-accent"
              />
              {!collapsed && (
                <span className="font-mono text-sm font-semibold tracking-wider text-fg uppercase">
                  Gateward
                </span>
              )}
            </Link>

            {!collapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-expanded={!collapsed}
                aria-label="Collapse navigation sidebar"
                title="Collapse sidebar"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted transition-colors hover:border-border hover:bg-elevated hover:text-fg"
              >
                <PanelLeftCloseIcon className="h-4 w-4" />
              </button>
            )}
          </div>

          {collapsed && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={toggleSidebar}
                aria-expanded={!collapsed}
                aria-label="Expand navigation sidebar"
                title="Expand sidebar"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-elevated text-muted transition-colors hover:border-border-strong hover:text-fg"
              >
                <PanelLeftOpenIcon className="h-4 w-4" />
              </button>
            </div>
          )}

          <nav aria-label="Workspace navigation" className="space-y-5">
            {renderNavGroup("Core", CORE_NAV_ITEMS, collapsed)}
            {renderNavGroup("Governance", GOVERNANCE_NAV_ITEMS, collapsed)}
            {renderNavGroup("Account", ACCOUNT_NAV_ITEMS, collapsed)}
          </nav>
        </div>

        <div className="space-y-3 border-t border-border p-3">
          {!collapsed && (
            <div className="min-w-0 px-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[10px] tracking-widest text-muted uppercase">
                  Signed In
                </p>
                <Link href="/app/billing">
                  <Badge
                    variant={planTier === "free" ? "neutral" : "accent"}
                    size="sm"
                  >
                    {planTier}
                  </Badge>
                </Link>
              </div>
              <p className="mt-1 truncate font-mono text-xs text-fg">
                {userEmail}
              </p>
            </div>
          )}

          <div
            className={`flex items-center ${
              collapsed ? "justify-center" : "justify-between gap-2 px-1"
            }`}
          >
            <SignOutButton compact={collapsed} />
            {!collapsed && (
              <Link
                href="/security"
                className="font-mono text-[11px] text-muted transition-colors hover:text-fg"
              >
                Security
              </Link>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      <Drawer
        isOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="left"
        eyebrow="Zero-Knowledge Workspace"
        title="Gateward"
        footer={
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-xs text-fg">
                {userEmail}
              </span>
              <Badge
                variant={planTier === "free" ? "neutral" : "accent"}
                size="sm"
              >
                {planTier}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <SignOutButton />
              <Link
                href="/security"
                onClick={() => setMobileOpen(false)}
                className="font-mono text-[11px] text-muted hover:text-fg"
              >
                Security
              </Link>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          <Link
            href="/app/send"
            onClick={() => setMobileOpen(false)}
            className={buttonStyles({
              variant: "primary",
              size: "sm",
              fullWidth: true,
            })}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>New Transfer</span>
          </Link>

          <nav aria-label="Mobile app navigation" className="space-y-5">
            {renderNavGroup("Core", CORE_NAV_ITEMS, false, () =>
              setMobileOpen(false),
            )}
            {renderNavGroup("Governance", GOVERNANCE_NAV_ITEMS, false, () =>
              setMobileOpen(false),
            )}
            {renderNavGroup("Account", ACCOUNT_NAV_ITEMS, false, () =>
              setMobileOpen(false),
            )}
          </nav>

          <div className="flex items-center justify-between border-t border-border pt-4">
            <span className="font-mono text-[11px] text-muted uppercase">
              Theme
            </span>
            <ThemeToggle compact />
          </div>
        </div>
      </Drawer>

      {/* Main Content Area + Top Utility Bar */}
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div>
          <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur-sm">
            {/* Mobile Top Utility Bar */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 md:hidden">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  aria-expanded={mobileOpen}
                  aria-label="Open navigation menu"
                  onClick={() => setMobileOpen(true)}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-elevated text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
                >
                  <MenuIcon className="h-4 w-4" />
                </button>
                <Link href="/app" className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 rounded-full bg-accent"
                  />
                  <span className="font-mono text-xs font-semibold tracking-wider text-fg uppercase">
                    Gateward
                  </span>
                </Link>
              </div>

              <div className="flex items-center gap-2">
                <VaultStatusPill compact />
                <Link
                  href="/app/send"
                  aria-label="New Transfer"
                  className={buttonStyles({ variant: "primary", size: "icon" })}
                >
                  <PlusIcon className="h-4 w-4" />
                </Link>
              </div>
            </div>

            {/* Desktop Top Utility Bar */}
            <div className="hidden px-8 py-3 md:flex md:items-center md:justify-between md:gap-4">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs font-medium tracking-wider text-muted uppercase">
                  {currentSection}
                </span>
                <Link href="/app/billing">
                  <Badge
                    variant={planTier === "free" ? "neutral" : "accent"}
                    size="sm"
                  >
                    {planTier} Plan
                  </Badge>
                </Link>
              </div>

              <div className="flex items-center gap-2.5">
                <ThemeToggle compact />
                <VaultStatusPill />
                <Link
                  href="/app/send"
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  <span>New Transfer</span>
                </Link>
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
            {children}
          </main>
        </div>

        <footer className="border-t border-border px-4 py-5 text-xs text-muted sm:px-8">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
            <span>Gateward — A Pineforge Digital product</span>
            <span className="hidden font-mono text-[11px] sm:inline">
              Native Web Crypto · Zero-Knowledge Boundary
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
