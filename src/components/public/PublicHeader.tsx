"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  buttonStyles,
  CodeIcon,
  Drawer,
  FolderLockIcon,
  InboxIcon,
  LockIcon,
  MenuIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
} from "@/components/ui";

type DropdownKind = "product" | "resources";

const PRODUCT_ITEMS = [
  {
    href: "/product/send",
    label: "Send files & secrets",
    description: "Encrypted links, 6-digit email codes & local redaction",
    icon: "send" as const,
  },
  {
    href: "/product/dropboxes",
    label: "Client dropboxes",
    description: "No-login upload links, document checklists & phone QR scan",
    icon: "inbox" as const,
  },
  {
    href: "/product/rooms",
    label: "Exchange rooms",
    description: "Temporary two-way workspaces for back-and-forth client handoffs",
    icon: "rooms" as const,
  },
  {
    href: "/product/matters",
    label: "Client matters",
    description: "Encrypted client folders, policies & auditor compliance packs",
    icon: "matters" as const,
  },
] as const;

const RESOURCE_ITEMS = [
  {
    href: "/how-it-works",
    label: "How it works",
    description: "Plain-English walkthrough & honesty transparency table",
    icon: "lock" as const,
  },
  {
    href: "/security",
    label: "Security architecture",
    description: "Threat model, Web Crypto specification & CSP boundaries",
    icon: "shield" as const,
  },
  {
    href: "/verify",
    label: "Live Verify Lab",
    description: "Test encryption, tampering detection & certificates live",
    icon: "code" as const,
  },
] as const;

const TOP_LEVEL_LINKS = [
  { href: "/solutions", label: "Solutions" },
  { href: "/pricing", label: "Pricing" },
] as const;

function renderProductIcon(icon: (typeof PRODUCT_ITEMS)[number]["icon"]) {
  if (icon === "send") return <SendIcon className="h-4 w-4 text-accent" />;
  if (icon === "inbox") return <InboxIcon className="h-4 w-4 text-accent" />;
  if (icon === "rooms") {
    return <MessageSquareLockIcon className="h-4 w-4 text-accent" />;
  }
  return <FolderLockIcon className="h-4 w-4 text-accent" />;
}

function renderResourceIcon(icon: (typeof RESOURCE_ITEMS)[number]["icon"]) {
  if (icon === "lock") return <LockIcon className="h-4 w-4 text-accent" />;
  if (icon === "shield") return <ShieldIcon className="h-4 w-4 text-accent" />;
  return <CodeIcon className="h-4 w-4 text-accent" />;
}

function ChevronDownIcon({ rotated }: { rotated: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-3.5 w-3.5 transition-transform duration-150 ${rotated ? "rotate-180" : ""}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

interface PublicHeaderProps {
  isAuthenticated: boolean;
}

export function PublicHeader({ isAuthenticated }: PublicHeaderProps) {
  const pathname = usePathname();
  const [openMenu, setOpenMenu] = useState<{
    kind: DropdownKind;
    path: string;
  } | null>(null);
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);

  const navContainerRef = useRef<HTMLDivElement | null>(null);
  const productTriggerRef = useRef<HTMLButtonElement | null>(null);
  const resourcesTriggerRef = useRef<HTMLButtonElement | null>(null);

  const activeDropdown: DropdownKind | null =
    openMenu && openMenu.path === pathname ? openMenu.kind : null;
  const mobileOpen = mobileOpenPath === pathname;

  useEffect(() => {
    if (!activeDropdown) return;

    function handleMouseDown(event: MouseEvent) {
      if (
        navContainerRef.current &&
        !navContainerRef.current.contains(event.target as Node)
      ) {
        setOpenMenu(null);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        const currentKind = activeDropdown;
        setOpenMenu(null);
        if (currentKind === "product") {
          productTriggerRef.current?.focus();
        } else if (currentKind === "resources") {
          resourcesTriggerRef.current?.focus();
        }
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeDropdown]);

  function toggleDropdown(kind: DropdownKind) {
    setOpenMenu((prev) =>
      prev && prev.path === pathname && prev.kind === kind
        ? null
        : { kind, path: pathname },
    );
  }

  const productActive = pathname.startsWith("/product/");
  const resourcesActive =
    pathname === "/how-it-works" ||
    pathname.startsWith("/how-it-works/") ||
    pathname === "/security" ||
    pathname.startsWith("/security/") ||
    pathname === "/verify" ||
    pathname.startsWith("/verify/");

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur-md">
        <div
          ref={navContainerRef}
          className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6"
        >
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
            {/* Product Dropdown */}
            <div className="relative">
              <button
                ref={productTriggerRef}
                type="button"
                aria-expanded={activeDropdown === "product"}
                aria-haspopup="menu"
                onClick={() => toggleDropdown("product")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  productActive || activeDropdown === "product"
                    ? "bg-accent-soft/75 text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>Product</span>
                <ChevronDownIcon rotated={activeDropdown === "product"} />
              </button>

              {activeDropdown === "product" && (
                <div
                  role="menu"
                  aria-label="Product menu"
                  className="absolute left-0 top-full mt-2 w-80 rounded-2xl border border-border bg-surface p-2 gw-shadow-elevated"
                >
                  {PRODUCT_ITEMS.map((item) => {
                    const isItemActive = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setOpenMenu(null)}
                        className={`flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors ${
                          isItemActive
                            ? "bg-accent-soft/60 text-accent"
                            : "hover:bg-surface-subtle"
                        }`}
                      >
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft">
                          {renderProductIcon(item.icon)}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-fg">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-muted">
                            {item.description}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Resources Dropdown */}
            <div className="relative">
              <button
                ref={resourcesTriggerRef}
                type="button"
                aria-expanded={activeDropdown === "resources"}
                aria-haspopup="menu"
                onClick={() => toggleDropdown("resources")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  resourcesActive || activeDropdown === "resources"
                    ? "bg-accent-soft/75 text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>Resources</span>
                <ChevronDownIcon rotated={activeDropdown === "resources"} />
              </button>

              {activeDropdown === "resources" && (
                <div
                  role="menu"
                  aria-label="Resources menu"
                  className="absolute left-0 top-full mt-2 w-80 rounded-2xl border border-border bg-surface p-2 gw-shadow-elevated"
                >
                  {RESOURCE_ITEMS.map((item) => {
                    const isItemActive = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setOpenMenu(null)}
                        className={`flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors ${
                          isItemActive
                            ? "bg-accent-soft/60 text-accent"
                            : "hover:bg-surface-subtle"
                        }`}
                      >
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft">
                          {renderResourceIcon(item.icon)}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-fg">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-muted">
                            {item.description}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {TOP_LEVEL_LINKS.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setOpenMenu(null)}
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
                <span>Open workspace</span>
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
                  Get started
                </Link>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              type="button"
              aria-expanded={mobileOpen}
              aria-label="Open navigation menu"
              onClick={() => setMobileOpenPath(pathname)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:text-fg"
            >
              <MenuIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <Drawer
        isOpen={mobileOpen}
        onClose={() => setMobileOpenPath(null)}
        side="right"
        eyebrow="Navigation"
        title="Gateward"
        footer={
          <div className="flex flex-col gap-2">
            {isAuthenticated ? (
              <Link
                href="/app"
                onClick={() => setMobileOpenPath(null)}
                className={buttonStyles({
                  variant: "primary",
                  size: "md",
                  fullWidth: true,
                })}
              >
                Open workspace
              </Link>
            ) : (
              <>
                <Link
                  href="/signup"
                  onClick={() => setMobileOpenPath(null)}
                  className={buttonStyles({
                    variant: "primary",
                    size: "md",
                    fullWidth: true,
                  })}
                >
                  Get started free
                </Link>
                <Link
                  href="/login"
                  onClick={() => setMobileOpenPath(null)}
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
        <nav aria-label="Mobile navigation" className="space-y-6">
          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-muted">Product</p>
            {PRODUCT_ITEMS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpenPath(null)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-accent-soft text-accent"
                      : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                  }`}
                >
                  {renderProductIcon(item.icon)}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-muted">Resources</p>
            {RESOURCE_ITEMS.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpenPath(null)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-accent-soft text-accent"
                      : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                  }`}
                >
                  {renderResourceIcon(item.icon)}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-muted">Explore</p>
            {TOP_LEVEL_LINKS.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpenPath(null)}
                  className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-accent-soft text-accent"
                      : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                  }`}
                >
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </Drawer>
    </>
  );
}
