"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Badge,
  BuildingIcon,
  Button,
  ChevronLeftIcon,
  CodeIcon,
  Drawer,
  EyeIcon,
  FileCheckIcon,
  FolderLockIcon,
  GatewardLogo,
  InboxIcon,
  KeyIcon,
  LayoutDashboardIcon,
  LockIcon,
  LogOutIcon,
  MailIcon,
  MenuIcon,
  SettingsIcon,
  ShieldIcon,
  UsersIcon,
} from "@/components/ui";
import type { MaintenanceState } from "@/lib/operator/maintenance";

import {
  isSentinelRouteActive,
  SENTINEL_NAV_GROUPS,
  type SentinelNavIconKey,
} from "@/lib/operator/navigation";

function renderSentinelNavIcon(
  icon: SentinelNavIconKey,
  className: string,
): ReactNode {
  switch (icon) {
    case "dashboard":
      return <LayoutDashboardIcon className={className} />;
    case "sliders":
      return <SettingsIcon className={className} />;
    case "mail":
      return <MailIcon className={className} />;
    case "inbox":
      return <InboxIcon className={className} />;
    case "eye":
      return <EyeIcon className={className} />;
    case "shield":
      return <ShieldIcon className={className} />;
    case "users":
      return <UsersIcon className={className} />;
    case "key":
      return <KeyIcon className={className} />;
    case "building":
      return <BuildingIcon className={className} />;
    case "folder-lock":
      return <FolderLockIcon className={className} />;
    case "code":
      return <CodeIcon className={className} />;
    case "file-check":
      return <FileCheckIcon className={className} />;
  }
}

interface OperatorShellProps {
  userEmail: string;
  initialUnlockedUntil?: string | null;
  initialStepUpUntil?: string | null;
  hasActiveSandbox?: boolean;
  hasPasskeys?: boolean;
  maintenanceState?: MaintenanceState;
  activeSiteControlsCount?: number;
  newFeedbackCount?: number;
  serverTime?: string;
  children: ReactNode;
}

function getMinutesLeft(
  untilIso: string | null | undefined,
  referenceMs: number,
): number {
  if (!untilIso) return 0;
  const expiresMs = Date.parse(untilIso);
  if (!Number.isFinite(expiresMs) || expiresMs <= referenceMs) {
    return 0;
  }
  return Math.max(1, Math.ceil((expiresMs - referenceMs) / 60_000));
}

export function OperatorShell({
  userEmail,
  initialUnlockedUntil = null,
  initialStepUpUntil = null,
  hasActiveSandbox = false,
  hasPasskeys = true,
  maintenanceState = "off",
  activeSiteControlsCount = 0,
  newFeedbackCount = 0,
  serverTime,
  children,
}: OperatorShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [locking, setLocking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [eventStepUpUntil, setEventStepUpUntil] = useState<string | null>(null);
  const [referenceMs, setReferenceMs] = useState<number>(() => {
    const parsed = serverTime ? Date.parse(serverTime) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  });

  useEffect(() => {
    const interval = window.setInterval(() => {
      setReferenceMs(Date.now());
    }, 15_000);

    function handleStepUpEvent(event: Event) {
      const detail = (event as CustomEvent<{ expires_at?: string | null }>)
        .detail;
      if (detail?.expires_at) {
        setEventStepUpUntil(detail.expires_at);
        setReferenceMs(Date.now());
      }
    }

    window.addEventListener("gateward:operator-step-up", handleStepUpEvent);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener(
        "gateward:operator-step-up",
        handleStepUpEvent,
      );
    };
  }, []);

  const stepUpUntil = (() => {
    const initMs = initialStepUpUntil ? Date.parse(initialStepUpUntil) : 0;
    const evtMs = eventStepUpUntil ? Date.parse(eventStepUpUntil) : 0;
    return evtMs > initMs ? eventStepUpUntil : initialStepUpUntil;
  })();

  const unlockMinutesLeft = getMinutesLeft(initialUnlockedUntil, referenceMs);
  const stepUpMinutesLeft = getMinutesLeft(stepUpUntil, referenceMs);

  async function handleLockConsole() {
    setLocking(true);
    try {
      const res = await fetch("/api/operator/lock", { method: "POST" });
      if (res.ok) {
        router.push("/app");
        router.refresh();
      }
    } catch {
      // Ignore transient network errors without uncaught promise rejection
    } finally {
      setLocking(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (res.ok) {
        router.push("/login");
        router.refresh();
      }
    } catch {
      // Ignore transient network errors without uncaught promise rejection
    } finally {
      setSigningOut(false);
    }
  }

  function renderNavLinks(onNavigate?: () => void) {
    return (
      <div className="flex flex-1 flex-col justify-between gap-6">
        <div className="space-y-5">
          <Link
            href="/app"
            onClick={onNavigate}
            className="flex items-center gap-2 rounded-lg border border-border bg-canvas px-3 py-2 text-xs font-medium text-fg-secondary transition hover:border-border-strong hover:bg-surface hover:text-fg"
          >
            <ChevronLeftIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Back to Workspace</span>
          </Link>

          <nav aria-label="Gateward Sentinel navigation" className="space-y-5">
            {SENTINEL_NAV_GROUPS.map((group) => (
              <div key={group.id} className="space-y-1">
                <p className="px-3 pb-1 text-[11px] font-semibold text-muted">
                  {group.heading}
                </p>
                {group.items.map((item) => {
                  const active = isSentinelRouteActive(
                    pathname,
                    item.href,
                    item.exact,
                  );
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                        active
                          ? "bg-accent-soft text-accent"
                          : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {renderSentinelNavIcon(
                          item.icon,
                          `h-4 w-4 shrink-0 ${active ? "text-accent" : "text-muted"}`,
                        )}
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.href === "/operator/sandbox" && hasActiveSandbox && (
                        <Badge variant="warning">Active</Badge>
                      )}
                      {item.href === "/operator/feedback" &&
                        newFeedbackCount > 0 && (
                          <Badge variant="warning">{newFeedbackCount}</Badge>
                        )}
                      {item.href === "/operator/controls" &&
                        (maintenanceState === "active" ? (
                          <Badge variant="danger">Maint</Badge>
                        ) : maintenanceState === "countdown" ||
                          maintenanceState === "scheduled" ? (
                          <Badge variant="warning">Maint</Badge>
                        ) : activeSiteControlsCount > 0 ? (
                          <Badge variant="warning">
                            {activeSiteControlsCount}
                          </Badge>
                        ) : null)}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        <div className="space-y-3 border-t border-border pt-4">
          <div className="min-w-0 space-y-1.5 rounded-lg border border-border bg-canvas px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {unlockMinutesLeft > 0 && (
                <Badge variant="success">
                  Unlocked ({unlockMinutesLeft}m)
                </Badge>
              )}
              {stepUpMinutesLeft > 0 && (
                <Badge variant="warning">
                  Elevated ({stepUpMinutesLeft}m left)
                </Badge>
              )}
            </div>
            <p className="text-[11px] font-medium text-muted">Signed in operator</p>
            <p className="truncate text-xs font-medium text-fg">{userEmail}</p>
            {!hasPasskeys && (
              <div className="mt-1 rounded-lg border border-warning/30 bg-warning/10 p-2 text-xs text-fg-secondary">
                <p className="font-medium text-fg">Enroll a Passkey</p>
                <p className="mt-0.5 leading-snug">
                  Add a hardware or platform passkey in{" "}
                  <Link
                    href="/app/settings"
                    className="font-medium text-accent underline"
                  >
                    Account settings
                  </Link>{" "}
                  for phishing-resistant unlock.
                </p>
              </div>
            )}
          </div>
          <div className="space-y-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleLockConsole}
              loading={locking}
              loadingLabel="Locking..."
              disabled={locking || signingOut}
              leftIcon={
                !locking ? <LockIcon className="h-3.5 w-3.5" /> : undefined
              }
              className="w-full justify-center"
            >
              Lock Sentinel
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSignOut}
              loading={signingOut}
              loadingLabel="Signing out..."
              disabled={locking || signingOut}
              leftIcon={
                !signingOut ? (
                  <LogOutIcon className="h-3.5 w-3.5" />
                ) : undefined
              }
              className="w-full justify-center"
            >
              Sign Out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-fg">
      <a
        href="#operator-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg focus:shadow-lg"
      >
        Skip to Sentinel content
      </a>
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-surface/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Open Sentinel navigation"
            onClick={() => setMobileOpen(true)}
          >
            <MenuIcon className="h-5 w-5" />
          </Button>
          <div className="flex items-center gap-2">
            <GatewardLogo className="h-6 w-6 shrink-0" />
            <span className="font-display text-sm font-semibold tracking-tight text-fg">
              Gateward Sentinel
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
        title="Gateward Sentinel"
        description="Metadata-only platform controls"
      >
        <div className="flex h-full flex-col">
          {renderNavLinks(() => setMobileOpen(false))}
        </div>
      </Drawer>

      <div className="flex min-h-screen w-full flex-col lg:flex-row">
        {/* Desktop sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-border bg-surface px-4 py-6 lg:flex lg:flex-col">
          <div className="mb-6 flex items-center justify-between gap-2 px-1">
            <Link href="/operator" className="flex items-center gap-2.5">
              <GatewardLogo className="h-7 w-7 shrink-0" />
              <span className="font-display text-sm font-semibold tracking-tight text-fg">
                Gateward Sentinel
              </span>
            </Link>
            <Badge variant="accent">Operator</Badge>
          </div>
          {renderNavLinks()}
        </aside>

        {/* Main content */}
        <main
          id="operator-main-content"
          tabIndex={-1}
          className="min-w-0 w-full max-w-[1600px] flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
