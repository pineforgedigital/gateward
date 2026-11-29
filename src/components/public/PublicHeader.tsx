"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  BuildingIcon,
  buttonStyles,
  CodeIcon,
  Drawer,
  FolderLockIcon,
  InboxIcon,
  InfoIcon,
  LockIcon,
  MenuIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
} from "@/components/ui";

type DropdownKind = "product" | "solutions" | "resources";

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

const INDUSTRY_ITEMS = [
  {
    href: "/solutions",
    label: "All solutions",
    description: "Overview of B2B workflows",
  },
  {
    href: "/solutions/accounting",
    label: "Accounting & tax",
    description: "Checklists, W-9s & phone QR scans",
  },
  {
    href: "/solutions/legal",
    label: "Law firms & legal ops",
    description: "Private matters & signed receipts",
  },
  {
    href: "/solutions/agencies",
    label: "Agencies & MSPs",
    description: "Credentials, .env files & PII scrub",
  },
  {
    href: "/solutions/it-security",
    label: "IT & security teams",
    description: "BYOS storage, quorums & compliance",
  },
] as const;

const COMPARE_ITEMS = [
  {
    href: "/compare/email",
    label: "vs. Email attachments",
    description: "Why inbox copies linger",
  },
  {
    href: "/compare/cloud-drives",
    label: "vs. Google Drive & Dropbox",
    description: "Temporary handoff vs. file cabinets",
  },
  {
    href: "/compare/client-portals",
    label: "vs. Traditional portals",
    description: "Zero passwords for clients",
  },
] as const;

const RESOURCE_LEARN_ITEMS = [
  {
    href: "/how-it-works",
    label: "How it works",
    description: "Plain-English lifecycle & privacy table",
    icon: "lock" as const,
  },
  {
    href: "/security",
    label: "Security architecture",
    description: "Threat model, Web Crypto & CSP",
    icon: "shield" as const,
  },
  {
    href: "/verify",
    label: "Live Verify Lab",
    description: "Test encryption & receipts live",
    icon: "code" as const,
  },
] as const;

const RESOURCE_GUIDE_ITEMS = [
  {
    href: "/help",
    label: "Help center",
    description: "Guides for clients & team owners",
  },
  {
    href: "/docs",
    label: "Developer docs",
    description: "API keys, HMAC webhooks & CLI",
  },
  {
    href: "/about",
    label: "About Gateward",
    description: "Philosophy & honest boundaries",
  },
  {
    href: "/changelog",
    label: "Changelog",
    description: "What's shipped across releases",
  },
] as const;

function renderProductIcon(icon: (typeof PRODUCT_ITEMS)[number]["icon"]) {
  if (icon === "send") return <SendIcon className="h-4 w-4 text-accent" />;
  if (icon === "inbox") return <InboxIcon className="h-4 w-4 text-accent" />;
  if (icon === "rooms") {
    return <MessageSquareLockIcon className="h-4 w-4 text-accent" />;
  }
  return <FolderLockIcon className="h-4 w-4 text-accent" />;
}

function renderLearnIcon(icon: (typeof RESOURCE_LEARN_ITEMS)[number]["icon"]) {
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
  const solutionsTriggerRef = useRef<HTMLButtonElement | null>(null);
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
        } else if (currentKind === "solutions") {
          solutionsTriggerRef.current?.focus();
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
  const solutionsActive =
    pathname === "/solutions" ||
    pathname.startsWith("/solutions/") ||
    pathname.startsWith("/compare/");
  const resourcesActive =
    pathname === "/how-it-works" ||
    pathname.startsWith("/how-it-works/") ||
    pathname === "/help" ||
    pathname === "/docs" ||
    pathname === "/security" ||
    pathname === "/verify" ||
    pathname === "/about" ||
    pathname === "/changelog";
  const pricingActive =
    pathname === "/pricing" || pathname.startsWith("/pricing/");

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
                  className="absolute left-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-surface p-2 gw-shadow-elevated"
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

            {/* Solutions & Compare Dropdown (Guardrail #1: viewport-safe 2-col panel) */}
            <div className="relative">
              <button
                ref={solutionsTriggerRef}
                type="button"
                aria-expanded={activeDropdown === "solutions"}
                aria-haspopup="menu"
                onClick={() => toggleDropdown("solutions")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  solutionsActive || activeDropdown === "solutions"
                    ? "bg-accent-soft/75 text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>Solutions</span>
                <ChevronDownIcon rotated={activeDropdown === "solutions"} />
              </button>

              {activeDropdown === "solutions" && (
                <div
                  role="menu"
                  aria-label="Solutions menu"
                  className="absolute left-1/2 top-full mt-2 grid w-[34rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 gap-3 rounded-2xl border border-border bg-surface p-3 gw-shadow-elevated sm:grid-cols-2"
                >
                  <div className="space-y-1">
                    <p className="px-2.5 py-1 text-xs font-semibold text-muted">
                      By industry
                    </p>
                    {INDUSTRY_ITEMS.map((item) => {
                      const isItemActive = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          onClick={() => setOpenMenu(null)}
                          className={`block rounded-xl px-2.5 py-2 transition-colors ${
                            isItemActive
                              ? "bg-accent-soft/60 text-accent"
                              : "hover:bg-surface-subtle"
                          }`}
                        >
                          <span className="block text-sm font-medium text-fg">
                            {item.label}
                          </span>
                          <span className="block text-xs text-muted">
                            {item.description}
                          </span>
                        </Link>
                      );
                    })}
                  </div>

                  <div className="space-y-1 border-t border-border pt-2 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                    <p className="px-2.5 py-1 text-xs font-semibold text-muted">
                      Compare Gateward
                    </p>
                    {COMPARE_ITEMS.map((item) => {
                      const isItemActive = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          onClick={() => setOpenMenu(null)}
                          className={`block rounded-xl px-2.5 py-2 transition-colors ${
                            isItemActive
                              ? "bg-accent-soft/60 text-accent"
                              : "hover:bg-surface-subtle"
                          }`}
                        >
                          <span className="block text-sm font-medium text-fg">
                            {item.label}
                          </span>
                          <span className="block text-xs text-muted">
                            {item.description}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Resources Dropdown (Guardrail #1: viewport-safe 2-col panel) */}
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
                  className="absolute left-1/2 top-full mt-2 grid w-[34rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 gap-3 rounded-2xl border border-border bg-surface p-3 gw-shadow-elevated sm:grid-cols-2"
                >
                  <div className="space-y-1">
                    <p className="px-2.5 py-1 text-xs font-semibold text-muted">
                      Trust &amp; verification
                    </p>
                    {RESOURCE_LEARN_ITEMS.map((item) => {
                      const isItemActive = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          onClick={() => setOpenMenu(null)}
                          className={`flex items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors ${
                            isItemActive
                              ? "bg-accent-soft/60 text-accent"
                              : "hover:bg-surface-subtle"
                          }`}
                        >
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft">
                            {renderLearnIcon(item.icon)}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-fg">
                              {item.label}
                            </span>
                            <span className="block text-xs text-muted">
                              {item.description}
                            </span>
                          </span>
                        </Link>
                      );
                    })}
                  </div>

                  <div className="space-y-1 border-t border-border pt-2 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                    <p className="px-2.5 py-1 text-xs font-semibold text-muted">
                      Guides &amp; company
                    </p>
                    {RESOURCE_GUIDE_ITEMS.map((item) => {
                      const isItemActive = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          onClick={() => setOpenMenu(null)}
                          className={`block rounded-xl px-2.5 py-2 transition-colors ${
                            isItemActive
                              ? "bg-accent-soft/60 text-accent"
                              : "hover:bg-surface-subtle"
                          }`}
                        >
                          <span className="block text-sm font-medium text-fg">
                            {item.label}
                          </span>
                          <span className="block text-xs text-muted">
                            {item.description}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <Link
              href="/pricing"
              aria-current={pricingActive ? "page" : undefined}
              onClick={() => setOpenMenu(null)}
              className={`relative rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                pricingActive
                  ? "bg-accent-soft/75 text-accent"
                  : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
              }`}
            >
              <span>Pricing</span>
              {pricingActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-accent"
                />
              )}
            </Link>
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
        <nav aria-label="Mobile navigation" className="space-y-5">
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
            <p className="px-3 text-xs font-semibold text-muted">Solutions</p>
            {INDUSTRY_ITEMS.map((item) => {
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
                  <BuildingIcon className="h-4 w-4 text-accent" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-muted">Compare</p>
            {COMPARE_ITEMS.map((item) => {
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
                  <InfoIcon className="h-4 w-4 text-accent" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>

          <div className="space-y-1">
            <p className="px-3 text-xs font-semibold text-muted">
              Resources &amp; pricing
            </p>
            {[...RESOURCE_LEARN_ITEMS, ...RESOURCE_GUIDE_ITEMS, { href: "/pricing", label: "Pricing" }].map(
              (item) => {
                const active = pathname === item.href;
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
              },
            )}
          </div>
        </nav>
      </Drawer>
    </>
  );
}
