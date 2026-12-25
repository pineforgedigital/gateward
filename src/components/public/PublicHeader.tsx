"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRightIcon,
  BuildingIcon,
  buttonStyles,
  ChevronRightIcon,
  CodeIcon,
  Drawer,
  FileCheckIcon,
  FolderLockIcon,
  GatewardLogo,
  InboxIcon,
  MenuIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
} from "@/components/ui";

type DropdownId = "product" | "solutions" | "security";
type MobileAccordionId = "product" | "solutions" | "resources";

interface DropdownItem {
  readonly href: string;
  readonly label: string;
  readonly description: string;
  readonly icon?: ReactNode;
  readonly iconToneClass?: string;
}

const PRODUCT_ITEMS: readonly DropdownItem[] = [
  {
    href: "/product/send",
    label: "Send files & secrets",
    description: "Private links, 6-digit email codes & redaction",
    icon: <SendIcon className="h-4 w-4" />,
  },
  {
    href: "/product/dropboxes",
    label: "File Requests",
    description: "Guided client checklists & phone camera uploads",
    icon: <InboxIcon className="h-4 w-4" />,
  },
  {
    href: "/product/rooms",
    label: "Client Rooms",
    description: "Temporary two-way encrypted workspaces",
    icon: <MessageSquareLockIcon className="h-4 w-4" />,
  },
  {
    href: "/product/matters",
    label: "Client Folders",
    description: "Organize client transfers & close in one click",
    icon: <FolderLockIcon className="h-4 w-4" />,
  },
];

const SOLUTIONS_INDUSTRY_ITEMS: readonly DropdownItem[] = [
  {
    href: "/solutions/accounting",
    label: "CPA & Tax Firms",
    description: "Tax document checklists & bulk client dispatch",
    icon: <BuildingIcon className="h-4 w-4" />,
  },
  {
    href: "/solutions/legal",
    label: "Law Firms & Legal",
    description: "Confidential Client Folders & signed receipts",
    icon: <FolderLockIcon className="h-4 w-4" />,
  },
  {
    href: "/solutions/agencies",
    label: "Agencies & MSPs",
    description: "Safer password, API key & deliverable transfers",
    icon: <CodeIcon className="h-4 w-4" />,
  },
  {
    href: "/solutions/it-security",
    label: "IT & Security Teams",
    description: "Custom S3/R2 storage, Team Approval & API",
    icon: <ShieldIcon className="h-4 w-4" />,
  },
];

const SOLUTIONS_HUB_ITEMS: readonly DropdownItem[] = [
  {
    href: "/solutions",
    label: "All Industry Solutions",
    description: "Explore every team workflow and template",
  },
  {
    href: "/compare",
    label: "Compare Gateward",
    description: "Vs. email attachments, cloud drives & client portals",
  },
];

const SECURITY_ITEMS: readonly DropdownItem[] = [
  {
    href: "/security",
    label: "Security Architecture",
    description: "Web Crypto specs, headers & threat model",
    icon: <ShieldIcon className="h-4 w-4" />,
  },
  {
    href: "/verify",
    label: "Verification Tools",
    description: "Test AES-256-GCM encryption & receipts locally",
    icon: <FileCheckIcon className="h-4 w-4" />,
  },
  {
    href: "/status",
    label: "System Status",
    description: "Live uptime and service health indicators",
  },
  {
    href: "/report",
    label: "Report Abuse",
    description: "Flag malicious links or copyright concerns",
  },
];

const MOBILE_QUICK_LINKS = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/security", label: "Security Architecture" },
] as const;

const MOBILE_RESOURCES_LINKS = [
  { href: "/verify", label: "Verification Tools" },
  { href: "/help", label: "Help Center" },
  { href: "/docs", label: "Developer Docs" },
  { href: "/status", label: "System Status" },
  { href: "/about", label: "About Gateward" },
  { href: "/changelog", label: "Changelog" },
  { href: "/contact", label: "Contact Us" },
  { href: "/report", label: "Report Abuse" },
] as const;

interface PublicHeaderProps {
  isAuthenticated: boolean;
}

function isRouteGroupActive(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function defaultMobileSections(
  pathname: string,
): Record<MobileAccordionId, boolean> {
  return {
    product: true,
    solutions: isRouteGroupActive(pathname, ["/solutions", "/compare"]),
    resources: isRouteGroupActive(pathname, [
      "/verify",
      "/help",
      "/docs",
      "/status",
      "/about",
      "/changelog",
      "/contact",
      "/report",
    ]),
  };
}

export function PublicHeader({ isAuthenticated }: PublicHeaderProps) {
  const pathname = usePathname();
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const [mobileAccordionState, setMobileAccordionState] = useState<{
    path: string;
    open: Record<MobileAccordionId, boolean>;
  }>(() => ({
    path: pathname,
    open: defaultMobileSections(pathname),
  }));
  const [openDropdownState, setOpenDropdownState] = useState<{
    path: string;
    id: DropdownId | null;
  }>({ path: pathname, id: null });

  const navRef = useRef<HTMLElement | null>(null);
  const triggerRefs = useRef<Record<DropdownId, HTMLButtonElement | null>>({
    product: null,
    solutions: null,
    security: null,
  });
  const mobileOpen = mobileOpenPath === pathname;
  const openMobileSections =
    mobileAccordionState.path === pathname
      ? mobileAccordionState.open
      : defaultMobileSections(pathname);

  function toggleMobileSection(id: MobileAccordionId) {
    setMobileAccordionState((prev) => {
      const base =
        prev.path === pathname ? prev.open : defaultMobileSections(pathname);
      return {
        path: pathname,
        open: { ...base, [id]: !base[id] },
      };
    });
  }
  const openDropdown =
    openDropdownState.path === pathname ? openDropdownState.id : null;
  const openDropdownRef = useRef<DropdownId | null>(openDropdown);

  useEffect(() => {
    openDropdownRef.current = openDropdown;
  }, [openDropdown]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        navRef.current &&
        event.target instanceof Node &&
        !navRef.current.contains(event.target)
      ) {
        setOpenDropdownState((prev) =>
          prev.id === null ? prev : { path: prev.path, id: null },
        );
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        const currentOpen = openDropdownRef.current;
        setOpenDropdownState((prev) =>
          prev.id === null ? prev : { path: prev.path, id: null },
        );
        if (currentOpen) {
          triggerRefs.current[currentOpen]?.focus();
        }
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  function toggleDropdown(id: DropdownId) {
    setOpenDropdownState((prev) => ({
      path: pathname,
      id: prev.path === pathname && prev.id === id ? null : id,
    }));
  }

  function closeDropdown() {
    setOpenDropdownState({ path: pathname, id: null });
  }

  const productActive = isRouteGroupActive(pathname, ["/product"]);
  const solutionsActive = isRouteGroupActive(pathname, [
    "/solutions",
    "/compare",
  ]);
  const howItWorksActive = isRouteGroupActive(pathname, ["/how-it-works"]);
  const securityActive = isRouteGroupActive(pathname, [
    "/security",
    "/verify",
    "/status",
    "/report",
  ]);
  const pricingActive = isRouteGroupActive(pathname, ["/pricing"]);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border/80 bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="group flex items-center gap-2.5">
            <GatewardLogo className="h-7 w-7 shrink-0 transition-transform duration-150 group-hover:scale-105" />
            <span className="font-display text-base font-semibold tracking-tight text-fg">
              Gateward
            </span>
          </Link>

          <nav
            ref={navRef}
            aria-label="Public navigation"
            className="hidden items-center gap-1 md:flex"
          >
            {/* Product Dropdown */}
            <div className="relative">
              <button
                ref={(el) => {
                  triggerRefs.current.product = el;
                }}
                type="button"
                aria-expanded={openDropdown === "product"}
                aria-controls="nav-dropdown-product"
                aria-haspopup="true"
                onClick={() => toggleDropdown("product")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  productActive || openDropdown === "product"
                    ? "bg-accent-soft/80 text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>Product</span>
                <ChevronRightIcon
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    openDropdown === "product" ? "rotate-90" : ""
                  }`}
                />
              </button>

              {openDropdown === "product" && (
                <div
                  id="nav-dropdown-product"
                  className="gw-animate-dropdown absolute top-full left-0 z-40 mt-2 w-80 rounded-xl border border-border bg-surface p-1.5 gw-shadow-elevated"
                >
                  {PRODUCT_ITEMS.map((item) => {
                    const active = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={closeDropdown}
                        className={`group/item flex items-start gap-3 rounded-lg p-2.5 transition-colors ${
                          active
                            ? "bg-accent-soft/75"
                            : "hover:bg-surface-subtle"
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                            active
                              ? "border-accent/25 bg-accent-soft text-accent"
                              : "border-border bg-surface text-fg-secondary group-hover/item:border-accent/25 group-hover/item:bg-accent-soft/60 group-hover/item:text-accent"
                          }`}
                        >
                          {item.icon}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-fg">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                            {item.description}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Solutions Dropdown */}
            <div className="relative">
              <button
                ref={(el) => {
                  triggerRefs.current.solutions = el;
                }}
                type="button"
                aria-expanded={openDropdown === "solutions"}
                aria-controls="nav-dropdown-solutions"
                aria-haspopup="true"
                onClick={() => toggleDropdown("solutions")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  solutionsActive || openDropdown === "solutions"
                    ? "bg-accent-soft/80 text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>Solutions</span>
                <ChevronRightIcon
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    openDropdown === "solutions" ? "rotate-90" : ""
                  }`}
                />
              </button>

              {openDropdown === "solutions" && (
                <div
                  id="nav-dropdown-solutions"
                  className="gw-animate-dropdown absolute top-full left-0 z-40 mt-2 w-80 rounded-xl border border-border bg-surface p-1.5 gw-shadow-elevated"
                >
                  {SOLUTIONS_INDUSTRY_ITEMS.map((item) => {
                    const active = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={closeDropdown}
                        className={`group/item flex items-start gap-3 rounded-lg p-2.5 transition-colors ${
                          active
                            ? "bg-accent-soft/75"
                            : "hover:bg-surface-subtle"
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                            active
                              ? "border-accent/25 bg-accent-soft text-accent"
                              : "border-border bg-surface text-fg-secondary group-hover/item:border-accent/25 group-hover/item:bg-accent-soft/60 group-hover/item:text-accent"
                          }`}
                        >
                          {item.icon}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-fg">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                            {item.description}
                          </span>
                        </span>
                      </Link>
                    );
                  })}

                  <div className="my-1.5 border-t border-border" />

                  {SOLUTIONS_HUB_ITEMS.map((item) => {
                    const active =
                      pathname === item.href ||
                      (item.href === "/compare" &&
                        pathname.startsWith("/compare/"));
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={closeDropdown}
                        className={`flex items-center justify-between rounded-xl px-3 py-2 transition-colors ${
                          active
                            ? "bg-accent-soft/75"
                            : "hover:bg-surface-subtle"
                        }`}
                      >
                        <span>
                          <span className="block text-xs font-semibold text-fg">
                            {item.label}
                          </span>
                          <span className="block text-[11px] text-muted">
                            {item.description}
                          </span>
                        </span>
                        <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* How it works */}
            <Link
              href="/how-it-works"
              aria-current={howItWorksActive ? "page" : undefined}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                howItWorksActive
                  ? "bg-accent-soft/80 text-accent"
                  : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
              }`}
            >
              How it works
            </Link>

            {/* Security Dropdown */}
            <div className="relative">
              <button
                ref={(el) => {
                  triggerRefs.current.security = el;
                }}
                type="button"
                aria-expanded={openDropdown === "security"}
                aria-controls="nav-dropdown-security"
                aria-haspopup="true"
                onClick={() => toggleDropdown("security")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  securityActive || openDropdown === "security"
                    ? "bg-accent-soft/80 text-accent"
                    : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                }`}
              >
                <span>Security</span>
                <ChevronRightIcon
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    openDropdown === "security" ? "rotate-90" : ""
                  }`}
                />
              </button>

              {openDropdown === "security" && (
                <div
                  id="nav-dropdown-security"
                  className="gw-animate-dropdown absolute top-full right-0 z-40 mt-2 w-72 rounded-xl border border-border bg-surface p-1.5 gw-shadow-elevated lg:left-0 lg:right-auto"
                >
                  {SECURITY_ITEMS.map((item) => {
                    const active = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={closeDropdown}
                        className={`group/item flex items-start gap-3 rounded-lg p-2.5 transition-colors ${
                          active
                            ? "bg-accent-soft/75"
                            : "hover:bg-surface-subtle"
                        }`}
                      >
                        {item.icon ? (
                          <span
                            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                              active
                                ? "border-accent/25 bg-accent-soft text-accent"
                                : "border-border bg-surface text-fg-secondary group-hover/item:border-accent/25 group-hover/item:bg-accent-soft/60 group-hover/item:text-accent"
                            }`}
                          >
                            {item.icon}
                          </span>
                        ) : (
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted">
                            <ArrowRightIcon className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-fg">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                            {item.description}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Pricing */}
            <Link
              href="/pricing"
              aria-current={pricingActive ? "page" : undefined}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                pricingActive
                  ? "bg-accent-soft/80 text-accent"
                  : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
              }`}
            >
              Pricing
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
                  Log in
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
            {isAuthenticated ? (
              <Link
                href="/app"
                className={buttonStyles({ variant: "primary", size: "sm" })}
              >
                <span>Workspace</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <Link
                href="/signup"
                className={buttonStyles({ variant: "primary", size: "sm" })}
              >
                Get started
              </Link>
            )}
            <button
              type="button"
              aria-expanded={mobileOpen}
              aria-label={
                mobileOpen ? "Close navigation menu" : "Open navigation menu"
              }
              onClick={() => setMobileOpenPath(pathname)}
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <MenuIcon className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      <Drawer
        isOpen={mobileOpen}
        onClose={() => setMobileOpenPath(null)}
        side="right"
        title="Gateward Navigation"
        headerContent={
          <Link
            href="/"
            onClick={() => setMobileOpenPath(null)}
            className="flex items-center gap-2.5"
          >
            <GatewardLogo className="h-6 w-6 shrink-0" />
            <span className="font-display text-base font-semibold tracking-tight text-fg">
              Gateward
            </span>
          </Link>
        }
        footer={
          <div className="flex flex-col gap-2.5">
            {isAuthenticated ? (
              <Link
                href="/app"
                onClick={() => setMobileOpenPath(null)}
                className={buttonStyles({
                  variant: "primary",
                  size: "lg",
                  fullWidth: true,
                })}
              >
                <span>Open workspace</span>
                <ArrowRightIcon className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/signup"
                  onClick={() => setMobileOpenPath(null)}
                  className={buttonStyles({
                    variant: "primary",
                    size: "lg",
                    fullWidth: true,
                  })}
                >
                  <span>Get started free</span>
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  onClick={() => setMobileOpenPath(null)}
                  className={buttonStyles({
                    variant: "secondary",
                    size: "lg",
                    fullWidth: true,
                  })}
                >
                  Log in
                </Link>
              </>
            )}
          </div>
        }
      >
        <nav aria-label="Mobile navigation" className="space-y-4">
          {/* Quick primary destinations */}
          <div className="space-y-1">
            {MOBILE_QUICK_LINKS.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpenPath(null)}
                  className={`flex min-h-[44px] items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
                    active
                      ? "bg-accent-soft text-accent"
                      : "text-fg hover:bg-surface-subtle"
                  }`}
                >
                  <span>{item.label}</span>
                  <ChevronRightIcon
                    className={`h-4 w-4 shrink-0 ${
                      active ? "text-accent" : "text-muted"
                    }`}
                  />
                </Link>
              );
            })}
          </div>

          {/* Product Accordion */}
          <div className="border-t border-border pt-3">
            <button
              type="button"
              aria-expanded={openMobileSections.product}
              aria-controls="mobile-nav-product"
              onClick={() => toggleMobileSection("product")}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-muted transition-colors hover:bg-surface-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span>Product</span>
              <ChevronRightIcon
                className={`h-4 w-4 transition-transform duration-150 ${
                  openMobileSections.product ? "rotate-90 text-fg" : ""
                }`}
              />
            </button>
            {openMobileSections.product && (
              <div id="mobile-nav-product" className="mt-1 space-y-1">
                {PRODUCT_ITEMS.map((item) => {
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpenPath(null)}
                      className={`flex min-h-[48px] items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors ${
                        active
                          ? "bg-accent-soft/80 text-accent"
                          : "hover:bg-surface-subtle"
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                          active
                            ? "border-accent/25 bg-accent-soft text-accent"
                            : "border-border bg-surface text-fg-secondary"
                        }`}
                      >
                        {item.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-fg">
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

          {/* Solutions & Compare Accordion */}
          <div className="border-t border-border pt-3">
            <button
              type="button"
              aria-expanded={openMobileSections.solutions}
              aria-controls="mobile-nav-solutions"
              onClick={() => toggleMobileSection("solutions")}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-muted transition-colors hover:bg-surface-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span>Solutions &amp; Compare</span>
              <ChevronRightIcon
                className={`h-4 w-4 transition-transform duration-150 ${
                  openMobileSections.solutions ? "rotate-90 text-fg" : ""
                }`}
              />
            </button>
            {openMobileSections.solutions && (
              <div id="mobile-nav-solutions" className="mt-1 space-y-1">
                {SOLUTIONS_INDUSTRY_ITEMS.map((item) => {
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpenPath(null)}
                      className={`flex min-h-[46px] items-center gap-3 rounded-xl px-2.5 py-2 transition-colors ${
                        active
                          ? "bg-accent-soft/80 text-accent"
                          : "hover:bg-surface-subtle"
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                          active
                            ? "border-accent/25 bg-accent-soft text-accent"
                            : "border-border bg-surface text-fg-secondary"
                        }`}
                      >
                        {item.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-fg">
                          {item.label}
                        </span>
                        <span className="block text-xs leading-snug text-muted">
                          {item.description}
                        </span>
                      </span>
                    </Link>
                  );
                })}
                {SOLUTIONS_HUB_ITEMS.map((item) => {
                  const isCompare = item.href === "/compare";
                  const active =
                    pathname === item.href ||
                    (isCompare && pathname.startsWith("/compare/"));
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpenPath(null)}
                      className={`flex min-h-[44px] items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                        active
                          ? "bg-accent-soft text-accent"
                          : "text-fg-secondary hover:bg-surface-subtle hover:text-fg"
                      }`}
                    >
                      <span>{item.label}</span>
                      <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Resources & Company Accordion */}
          <div className="border-t border-border pt-3">
            <button
              type="button"
              aria-expanded={openMobileSections.resources}
              aria-controls="mobile-nav-resources"
              onClick={() => toggleMobileSection("resources")}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-muted transition-colors hover:bg-surface-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span>Resources &amp; Company</span>
              <ChevronRightIcon
                className={`h-4 w-4 transition-transform duration-150 ${
                  openMobileSections.resources ? "rotate-90 text-fg" : ""
                }`}
              />
            </button>
            {openMobileSections.resources && (
              <div id="mobile-nav-resources" className="mt-1 space-y-0.5">
                {MOBILE_RESOURCES_LINKS.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMobileOpenPath(null)}
                      className={`flex min-h-[44px] items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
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
            )}
          </div>
        </nav>
      </Drawer>
    </>
  );
}
