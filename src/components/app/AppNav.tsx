"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { CommandPaletteModal } from "@/components/app/CommandPaletteModal";
import { KeyboardShortcutsModal } from "@/components/app/KeyboardShortcutsModal";
import { SignOutButton } from "@/components/app/SignOutButton";
import { useVaultKey } from "@/components/app/VaultKeyProvider";
import { WorkspaceOnboardingTour } from "@/components/dashboard/WorkspaceOnboardingTour";
import { AnnouncementBanner } from "@/components/shared/AnnouncementBanner";
import { BetaFeedbackModal } from "@/components/shared/BetaFeedbackModal";
import {
  AlertBanner,
  Badge,
  BuildingIcon,
  buttonStyles,
  CodeIcon,
  CreditCardIcon,
  Drawer,
  FileCheckIcon,
  FingerprintIcon,
  FolderLockIcon,
  GatewardLogo,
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
  ShieldIcon,
  UnlockIcon,
  useToast,
  UsersIcon,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type { AnnouncementLevel } from "@/lib/operator/settings";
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
  iconAccentClass?: string;
  inactiveIconAccentClass?: string;
  tourTargetId?: string;
  hardNavigate?: boolean;
}

const CORE_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app",
    label: "Overview",
    exact: true,
    icon: (cls) => <LayoutDashboardIcon className={cls} />,
    iconAccentClass: "text-accent",
    inactiveIconAccentClass: "text-accent/75",
    tourTargetId: "nav-overview",
  },
  {
    href: "/app/send",
    label: "Send",
    exact: false,
    icon: (cls) => <SendIcon className={cls} />,
    iconAccentClass: "text-accent",
    inactiveIconAccentClass: "text-accent/75",
    tourTargetId: "nav-send",
  },
  {
    href: "/app/dropboxes",
    label: "File Requests",
    exact: false,
    icon: (cls) => <InboxIcon className={cls} />,
    iconAccentClass: "text-sage-fg",
    inactiveIconAccentClass: "text-sage-fg/75",
    tourTargetId: "nav-dropboxes",
  },
  {
    href: "/app/rooms",
    label: "Client Rooms",
    exact: false,
    icon: (cls) => <MessageSquareLockIcon className={cls} />,
    iconAccentClass: "text-info-fg",
    inactiveIconAccentClass: "text-info-fg/75",
    tourTargetId: "nav-rooms",
  },
];

const ORGANIZE_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app/matters",
    label: "Client Folders",
    exact: false,
    icon: (cls) => <FolderLockIcon className={cls} />,
    iconAccentClass: "text-bronze-fg",
    inactiveIconAccentClass: "text-bronze-fg/75",
  },
  {
    href: "/app/contacts",
    label: "Contacts",
    exact: false,
    icon: (cls) => <UsersIcon className={cls} />,
  },
];

const TEAM_COMPLIANCE_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app/team",
    label: "Team",
    exact: false,
    icon: (cls) => <BuildingIcon className={cls} />,
  },
  {
    href: "/app/audit",
    label: "Audit Log",
    exact: false,
    icon: (cls) => <FileCheckIcon className={cls} />,
  },
];

const ACCOUNT_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/app/billing",
    label: "Billing",
    exact: false,
    icon: (cls) => <CreditCardIcon className={cls} />,
  },
  {
    href: "/app/settings",
    label: "Settings",
    exact: false,
    icon: (cls) => <SettingsIcon className={cls} />,
    tourTargetId: "nav-settings",
  },
  {
    href: "/app/developer",
    label: "API & Integrations",
    exact: false,
    icon: (cls) => <CodeIcon className={cls} />,
  },
];

const ALL_NAV_ITEMS: readonly NavItem[] = [
  ...CORE_NAV_ITEMS,
  ...ORGANIZE_NAV_ITEMS,
  ...TEAM_COMPLIANCE_NAV_ITEMS,
  ...ACCOUNT_NAV_ITEMS,
];

const OPERATOR_NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/operator",
    label: "Sentinel",
    exact: false,
    icon: (cls) => <ShieldIcon className={cls} />,
    hardNavigate: true,
  },
];

function isActiveRoute(pathname: string, href: string, exact: boolean): boolean {
  if (exact) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function getSectionLabel(pathname: string, isOperator: boolean): string {
  const candidates = isOperator
    ? [...ALL_NAV_ITEMS, ...OPERATOR_NAV_ITEMS]
    : ALL_NAV_ITEMS;
  const matched = candidates.find((item) =>
    isActiveRoute(pathname, item.href, item.exact),
  );
  return matched?.label ?? "Workspace";
}

function formatPlanLabel(tier: PlanTier): string {
  return `${tier.charAt(0).toUpperCase()}${tier.slice(1)}`;
}

interface VaultStatusPillProps {
  compact?: boolean;
}

export function VaultStatusPill({ compact = false }: VaultStatusPillProps) {
  const toast = useToast();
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
        data-tour-target="vault-status"
        onClick={() => {
          lockKeys();
          toast.info(
            "Vault locked",
            "Decrypted keys were cleared from browser memory.",
          );
        }}
        title="Click to lock and clear decrypted keys from this browser"
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-success/25 bg-success-soft px-3 text-xs font-medium text-success-fg transition-colors hover:border-warning/40 hover:bg-warning-soft hover:text-warning-fg"
      >
        <UnlockIcon className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? "Lock" : "Lock Vault"}</span>
      </button>
    );
  }

  const canUnlock = canUnlockWithPassword || canUnlockWithPasskeyPrf;

  return (
    <button
      type="button"
      data-tour-target="vault-status"
      onClick={openUnlockModal}
      disabled={!canUnlock}
      title={
        canUnlockWithPasskeyPrf
          ? "Unlock workspace keys with a passkey or password"
          : "Unlock workspace keys in this browser"
      }
      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
    >
      {canUnlockWithPasskeyPrf ? (
        <FingerprintIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
      ) : (
        <LockIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
      )}
      <span>
        {compact
          ? canUnlockWithPasskeyPrf
            ? "Passkey"
            : "Unlock"
          : canUnlockWithPasskeyPrf
            ? "Unlock vault (Passkey)"
            : "Unlock vault"}
      </span>
    </button>
  );
}

interface AppShellProps {
  userEmail: string;
  userDisplayName?: string | null;
  planTier: PlanTier;
  isOperator?: boolean;
  mfaRequiredOrgNames?: readonly string[];
  initialSidebar?: SidebarPreference;
  initialTourCompleted?: boolean;
  announcementBanner?: string | null;
  announcementLevel?: AnnouncementLevel;
  announcementCtaLabel?: string | null;
  announcementCtaHref?: string | null;
  children: ReactNode;
}

export function AppShell({
  userEmail,
  userDisplayName = null,
  planTier,
  isOperator = false,
  mfaRequiredOrgNames = [],
  initialSidebar = "expanded",
  initialTourCompleted = true,
  announcementBanner = null,
  announcementLevel = "info",
  announcementCtaLabel = null,
  announcementCtaHref = null,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tourSplashOpen, setTourSplashOpen] = useState(!initialTourCompleted);
  const [sidebarPref, setSidebarPref] =
    useState<SidebarPreference>(initialSidebar);

  useEffect(() => {
    function isTypingTarget(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) {
        return false;
      }
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      );
    }

    function handleGlobalKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (
        event.key === "?" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingTarget(event.target)
      ) {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  const collapsed = sidebarPref === "collapsed";
  const currentSection = getSectionLabel(pathname, isOperator);
  const isOnSendPage = isActiveRoute(pathname, "/app/send", false);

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
          <p className="px-3 pb-1 text-[11px] font-semibold text-muted">
            {heading}
          </p>
        )}
        {items.map((item) => {
          const active = isActiveRoute(pathname, item.href, item.exact);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={item.hardNavigate ? false : undefined}
              data-tour-target={!isCompactRail ? item.tourTargetId : undefined}
              aria-current={active ? "page" : undefined}
              title={isCompactRail ? item.label : undefined}
              onClick={(e) => {
                onNavigate?.();
                if (
                  item.hardNavigate &&
                  e.button === 0 &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey
                ) {
                  e.preventDefault();
                  window.location.assign(item.href);
                }
              }}
              className={`flex items-center rounded-lg text-[13px] transition-colors ${
                isCompactRail
                  ? "justify-center px-2 py-2"
                  : "gap-2.5 px-3 py-2"
              } ${
                active
                  ? "bg-accent-soft font-medium text-accent"
                  : "font-normal text-fg-secondary hover:bg-surface-subtle hover:text-fg"
              }`}
            >
              {item.icon(
                `h-4 w-4 shrink-0 ${
                  active
                    ? item.iconAccentClass ?? "text-accent"
                    : item.inactiveIconAccentClass ?? "text-muted"
                }`,
              )}
              {!isCompactRail && (
                <span className="truncate">{item.label}</span>
              )}
            </Link>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-canvas text-fg md:flex-row">
      <div
        aria-hidden={tourSplashOpen || undefined}
        className={`flex min-h-screen min-w-0 flex-1 flex-col transition-all duration-300 md:flex-row ${
          tourSplashOpen
            ? "pointer-events-none select-none opacity-55 blur-sm"
            : ""
        }`}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg focus:shadow-lg"
        >
          Skip to main content
        </a>
      {/* Desktop Left Sidebar Rail */}
      <aside
        className={`hidden md:sticky md:top-0 md:flex md:h-screen md:shrink-0 md:flex-col md:justify-between md:border-r md:border-border md:bg-surface md:transition-[width] md:duration-150 ${
          collapsed ? "md:w-16" : "md:w-64"
        }`}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
          <div
            className={`flex items-center ${
              collapsed ? "justify-center" : "justify-between px-2"
            }`}
          >
            <Link
              href="/app"
              className="flex items-center gap-2.5 rounded-lg py-0.5"
              title="Gateward Workspace Overview"
            >
              <GatewardLogo className="h-7 w-7 shrink-0" />
              {!collapsed && (
                <span className="font-display text-base font-semibold tracking-tight text-fg">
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
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-subtle hover:text-fg"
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
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-muted shadow-2xs transition-colors hover:border-border-strong hover:text-fg"
              >
                <PanelLeftOpenIcon className="h-4 w-4" />
              </button>
            </div>
          )}

          <nav aria-label="Workspace navigation" className="space-y-5">
            {renderNavGroup("Core", CORE_NAV_ITEMS, collapsed)}
            {renderNavGroup("Organize", ORGANIZE_NAV_ITEMS, collapsed)}
            {renderNavGroup(
              "Team & Compliance",
              TEAM_COMPLIANCE_NAV_ITEMS,
              collapsed,
            )}
            {renderNavGroup("Account", ACCOUNT_NAV_ITEMS, collapsed)}
            {isOperator &&
              renderNavGroup("Safety", OPERATOR_NAV_ITEMS, collapsed)}
          </nav>
        </div>

        <div className="space-y-3 border-t border-border p-3.5">
          {!collapsed && (
            <div className="min-w-0 rounded-lg border border-border bg-canvas px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted">
                  Signed in
                </span>
                <Link href="/app/billing">
                  <Badge
                    variant={planTier === "free" ? "neutral" : "accent"}
                    size="sm"
                  >
                    {formatPlanLabel(planTier)}
                  </Badge>
                </Link>
              </div>
              {userDisplayName && (
                <p className="mt-1 truncate text-xs font-semibold text-fg">
                  {userDisplayName}
                </p>
              )}
              <p
                className={
                  userDisplayName
                    ? "truncate text-[11px] text-muted"
                    : "mt-1 truncate text-xs font-medium text-fg"
                }
              >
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
              <div className="flex items-center gap-3">
                <Link
                  href="/"
                  className="text-xs text-muted transition-colors hover:text-fg"
                >
                  Home
                </Link>
                <Link
                  href="/security"
                  className="text-xs text-muted transition-colors hover:text-fg"
                >
                  Security
                </Link>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      <Drawer
        isOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="left"
        eyebrow="Zero-knowledge workspace"
        title="Gateward"
        footer={
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                {userDisplayName && (
                  <p className="truncate text-xs font-semibold text-fg">
                    {userDisplayName}
                  </p>
                )}
                <span
                  className={
                    userDisplayName
                      ? "block truncate text-[11px] text-muted"
                      : "block truncate text-xs font-medium text-fg"
                  }
                >
                  {userEmail}
                </span>
              </div>
              <Link href="/app/billing" onClick={() => setMobileOpen(false)}>
                <Badge
                  variant={planTier === "free" ? "neutral" : "accent"}
                  size="sm"
                >
                  {formatPlanLabel(planTier)}
                </Badge>
              </Link>
            </div>
            <div className="flex items-center justify-between gap-2">
              <SignOutButton />
              <div className="flex items-center gap-3">
                <Link
                  href="/"
                  onClick={() => setMobileOpen(false)}
                  className="text-xs text-muted hover:text-fg"
                >
                  Home
                </Link>
                <Link
                  href="/security"
                  onClick={() => setMobileOpen(false)}
                  className="text-xs text-muted hover:text-fg"
                >
                  Security
                </Link>
              </div>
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
            {renderNavGroup("Organize", ORGANIZE_NAV_ITEMS, false, () =>
              setMobileOpen(false),
            )}
            {renderNavGroup(
              "Team & Compliance",
              TEAM_COMPLIANCE_NAV_ITEMS,
              false,
              () => setMobileOpen(false),
            )}
            {renderNavGroup("Account", ACCOUNT_NAV_ITEMS, false, () =>
              setMobileOpen(false),
            )}
            {isOperator &&
              renderNavGroup("Safety", OPERATOR_NAV_ITEMS, false, () =>
                setMobileOpen(false),
              )}
          </nav>
        </div>
      </Drawer>

      {/* Main Content Area + Top Utility Bar */}
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div>
          <AnnouncementBanner
            message={announcementBanner}
            level={announcementLevel}
            ctaLabel={announcementCtaLabel}
            ctaHref={announcementCtaHref}
          />
          <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur-md">
            {/* Mobile Top Utility Bar */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 md:hidden">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  aria-expanded={mobileOpen}
                  aria-label={
                    mobileOpen ? "Close navigation menu" : "Open navigation menu"
                  }
                  onClick={() => setMobileOpen(true)}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:text-fg"
                >
                  <MenuIcon className="h-4 w-4" />
                </button>
                <Link href="/app" className="flex items-center gap-2">
                  <GatewardLogo className="h-6 w-6 shrink-0" />
                  <span className="font-display text-sm font-semibold tracking-tight text-fg">
                    Gateward
                  </span>
                </Link>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Open workspace command palette"
                  onClick={() => setCommandPaletteOpen(true)}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:text-fg"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                </button>
                <VaultStatusPill compact />
                {!isOnSendPage && (
                  <Link
                    href="/app/send"
                    aria-label="New Transfer"
                    className={buttonStyles({ variant: "primary", size: "icon" })}
                  >
                    <PlusIcon className="h-4 w-4" />
                  </Link>
                )}
              </div>
            </div>

            {/* Desktop Top Utility Bar */}
            <div className="hidden px-8 py-3 md:flex md:items-center md:justify-between md:gap-4">
              <div className="flex items-center gap-2.5">
                <span className="font-display text-sm font-semibold text-fg">
                  {currentSection}
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setCommandPaletteOpen(true)}
                  className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface-subtle px-3 text-xs text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                  <span>Search workspace...</span>
                  <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                    Ctrl K
                  </kbd>
                </button>
                <VaultStatusPill />
                {!isOnSendPage && (
                  <Link
                    href="/app/send"
                    className={buttonStyles({ variant: "primary", size: "sm" })}
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    <span>New Transfer</span>
                  </Link>
                )}
              </div>
            </div>
          </header>

          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-6xl px-4 py-6 focus:outline-none sm:px-8 sm:py-8"
          >
            {mfaRequiredOrgNames.length > 0 && (
              <div className="mb-6">
                <AlertBanner
                  variant="warning"
                  title="Organization MFA enrollment required"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p>
                      {mfaRequiredOrgNames.join(", ")} requires a Passkey or
                      Authenticator App (TOTP) before accessing organization
                      resources.
                    </p>
                    <Link
                      href="/app/settings?tab=passkeys"
                      className={buttonStyles({
                        variant: "secondary",
                        size: "sm",
                      })}
                    >
                      Enroll MFA in Settings
                    </Link>
                  </div>
                </AlertBanner>
              </div>
            )}
            {children}
          </main>
        </div>

        <footer className="border-t border-border px-4 py-5 text-xs text-muted sm:px-8">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4">
            <span>Gateward by Pineforge Digital LLC</span>
            <nav
              aria-label="Public site links"
              className="flex flex-wrap items-center gap-4"
            >
              <Link href="/" className="transition-colors hover:text-fg">
                Main site
              </Link>
              <Link href="/help" className="transition-colors hover:text-fg">
                Help
              </Link>
              <Link href="/docs" className="transition-colors hover:text-fg">
                Docs
              </Link>
              <Link href="/security" className="transition-colors hover:text-fg">
                Security
              </Link>
              <button
                type="button"
                onClick={() => setFeedbackOpen(true)}
                className="cursor-pointer transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Beta feedback
              </button>
            </nav>
          </div>
        </footer>
      </div>
      </div>

      <CommandPaletteModal
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <KeyboardShortcutsModal
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />

      <WorkspaceOnboardingTour
        initialCompleted={initialTourCompleted}
        onSplashOpenChange={setTourSplashOpen}
      />

      <BetaFeedbackModal
        isOpen={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        defaultEmail={userEmail}
        pagePath={pathname}
      />
    </div>
  );
}
