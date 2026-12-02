"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Badge,
  BuildingIcon,
  Button,
  ChevronLeftIcon,
  CodeIcon,
  Drawer,
  FileCheckIcon,
  FolderLockIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MenuIcon,
  ShieldIcon,
  UsersIcon,
} from "@/components/ui";

interface OperatorNavItem {
  href: string;
  label: string;
  exact: boolean;
  icon: (className: string) => ReactNode;
}

const OPERATOR_NAV_ITEMS: readonly OperatorNavItem[] = [
  {
    href: "/operator",
    label: "Overview & Controls",
    exact: true,
    icon: (cls) => <LayoutDashboardIcon className={cls} />,
  },
  {
    href: "/operator/users",
    label: "Users & Billing",
    exact: false,
    icon: (cls) => <UsersIcon className={cls} />,
  },
  {
    href: "/operator/orgs",
    label: "Organizations",
    exact: false,
    icon: (cls) => <BuildingIcon className={cls} />,
  },
  {
    href: "/operator/resources",
    label: "Resources",
    exact: false,
    icon: (cls) => <FolderLockIcon className={cls} />,
  },
  {
    href: "/operator/queues",
    label: "Worker & Queues",
    exact: false,
    icon: (cls) => <CodeIcon className={cls} />,
  },
  {
    href: "/operator/safety",
    label: "Safety & Takedowns",
    exact: false,
    icon: (cls) => <ShieldIcon className={cls} />,
  },
  {
    href: "/operator/audit",
    label: "Audit Log",
    exact: false,
    icon: (cls) => <FileCheckIcon className={cls} />,
  },
];

interface OperatorShellProps {
  userEmail: string;
  children: ReactNode;
}

export function OperatorShell({ userEmail, children }: OperatorShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  function isActive(item: OperatorNavItem): boolean {
    if (item.exact) {
      return pathname === item.href;
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  function renderNavLinks(onNavigate?: () => void) {
    return (
      <div className="flex flex-1 flex-col justify-between gap-6">
        <div className="space-y-4">
          <Link
            href="/app"
            onClick={onNavigate}
            className="flex items-center gap-2 rounded-lg border border-border bg-elevated/60 px-3 py-2 text-xs font-medium text-fg-secondary transition hover:border-accent/40 hover:text-fg"
          >
            <ChevronLeftIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Back to Workspace</span>
          </Link>

          <nav aria-label="Admin Console navigation" className="space-y-1">
            {OPERATOR_NAV_ITEMS.map((item) => {
              const active = isActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-accent/10 text-accent"
                      : "text-fg-secondary hover:bg-elevated hover:text-fg"
                  }`}
                >
                  {item.icon(
                    `h-4 w-4 shrink-0 ${active ? "text-accent" : "text-muted"}`,
                  )}
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t border-border pt-4">
          <div className="min-w-0 px-1">
            <p className="text-xs font-medium text-muted">Signed in operator</p>
            <p className="mt-0.5 truncate text-xs font-medium text-fg">
              {userEmail}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSignOut}
            loading={signingOut}
            loadingLabel="Signing out..."
            leftIcon={
              !signingOut ? <LogOutIcon className="h-3.5 w-3.5" /> : undefined
            }
            className="w-full justify-center"
          >
            Sign Out
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-fg">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-surface px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Open admin navigation"
            onClick={() => setMobileOpen(true)}
          >
            <MenuIcon className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-2">
            <ShieldIcon className="h-5 w-5 text-accent" />
            <span className="text-sm font-semibold text-fg">
              Gateward Admin
            </span>
          </div>
          <Badge variant="accent">Operator</Badge>
        </div>
        <Link
          href="/app"
          className="text-xs font-medium text-fg-secondary hover:text-fg"
        >
          Workspace
        </Link>
      </header>

      <Drawer
        isOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="left"
        size="sm"
        title="Gateward Admin"
        description="Metadata-only platform controls"
      >
        <div className="flex h-full flex-col">{renderNavLinks(() => setMobileOpen(false))}</div>
      </Drawer>

      <div className="mx-auto flex min-h-screen max-w-7xl flex-col lg:flex-row">
        {/* Desktop sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-border bg-surface px-4 py-6 lg:flex lg:flex-col">
          <div className="mb-6 flex items-center justify-between gap-2 px-1">
            <Link href="/operator" className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 text-accent">
                <ShieldIcon className="h-4 w-4" />
              </div>
              <span className="text-sm font-semibold tracking-tight text-fg">
                Gateward Admin
              </span>
            </Link>
            <Badge variant="accent">Operator</Badge>
          </div>
          {renderNavLinks()}
        </aside>

        {/* Main content */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
