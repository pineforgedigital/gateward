import Link from "next/link";
import type { ReactNode } from "react";
import { SectionAnchorCopyButton } from "@/components/public/SectionAnchorCopyButton";
import { RevealOnScroll } from "@/components/public/marketing/RevealOnScroll";
import {
  ArrowRightIcon,
  buttonStyles,
  CheckIcon,
  ChevronRightIcon,
} from "@/components/ui";

export interface BreadcrumbItem {
  readonly label: string;
  readonly href?: string;
}

export function MarketingBreadcrumbs({
  items,
  className = "",
}: {
  readonly items: readonly BreadcrumbItem[];
  readonly className?: string;
}) {
  if (items.length === 0) return null;

  return (
    <nav
      aria-label="Breadcrumb"
      className={`flex flex-wrap items-center gap-1.5 text-xs text-muted ${className}`}
    >
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
            {idx > 0 && (
              <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-border-strong" />
            )}
            {item.href && !isLast ? (
              <Link
                href={item.href}
                className="transition-colors hover:text-fg"
              >
                {item.label}
              </Link>
            ) : (
              <span
                aria-current={isLast ? "page" : undefined}
                className={isLast ? "font-medium text-fg-secondary" : undefined}
              >
                {item.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export interface HeroCta {
  readonly href: string;
  readonly label: string;
}

export interface TrustBarItem {
  readonly label: string;
  readonly value: string;
}

interface MarketingHeroProps {
  readonly breadcrumbs?: readonly BreadcrumbItem[];
  readonly eyebrow?: string;
  readonly title: string;
  readonly description: string;
  readonly primaryCta: HeroCta;
  readonly secondaryCta?: HeroCta;
  readonly visual?: ReactNode;
  readonly trustBar?: readonly TrustBarItem[];
}

export function MarketingHero({
  breadcrumbs,
  eyebrow,
  title,
  description,
  primaryCta,
  secondaryCta,
  visual,
  trustBar,
}: MarketingHeroProps) {
  return (
    <section className="gw-hero-grid border-b border-border bg-surface">
      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-24">
        <div
          className={
            visual
              ? "grid items-center gap-10 lg:grid-cols-12 lg:gap-12"
              : "max-w-3xl"
          }
        >
          <div className={visual ? "min-w-0 lg:col-span-6" : "min-w-0"}>
            {breadcrumbs && breadcrumbs.length > 0 && (
              <MarketingBreadcrumbs
                items={breadcrumbs}
                className="gw-animate-in mb-4"
              />
            )}
            {eyebrow && (
              <div className="gw-animate-in mb-4">
                <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-fg-secondary shadow-2xs">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-accent"
                  />
                  <span>{eyebrow}</span>
                </span>
              </div>
            )}
            <h1 className="gw-animate-in gw-animate-delay-1 font-display text-[1.9rem] leading-[1.12] font-semibold tracking-[-0.03em] text-fg sm:text-5xl sm:leading-[1.08]">
              {title}
            </h1>
            <p className="gw-animate-in gw-animate-delay-2 mt-4 max-w-xl text-sm leading-relaxed text-fg-secondary sm:mt-5 sm:text-base">
              {description}
            </p>

            <div className="gw-animate-in gw-animate-delay-3 mt-6 flex flex-col gap-2.5 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <Link
                href={primaryCta.href}
                className={`${buttonStyles({ variant: "primary", size: "lg" })} w-full justify-center sm:w-auto`}
              >
                <span>{primaryCta.label}</span>
                <ArrowRightIcon className="h-4 w-4" />
              </Link>
              {secondaryCta && (
                <Link
                  href={secondaryCta.href}
                  className={`${buttonStyles({ variant: "secondary", size: "lg" })} w-full justify-center sm:w-auto`}
                >
                  {secondaryCta.label}
                </Link>
              )}
            </div>
          </div>

          {visual && (
            <div className="gw-animate-in gw-animate-delay-2 min-w-0 lg:col-span-6">
              {visual}
            </div>
          )}
        </div>

        {trustBar && trustBar.length > 0 && (
          <dl className="gw-animate-in gw-animate-delay-3 mt-12 grid grid-cols-2 gap-x-6 gap-y-5 border-t border-border pt-7 sm:mt-16 sm:pt-8 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-border">
            {trustBar.map((item, idx) => (
              <div
                key={item.label}
                className={
                  idx === 0
                    ? "lg:pr-6"
                    : idx === trustBar.length - 1
                      ? "lg:pl-6"
                      : "lg:px-6"
                }
              >
                <dt className="text-xs font-medium text-muted">
                  {item.label}
                </dt>
                <dd className="mt-1 font-display text-sm font-semibold tabular-nums text-fg">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}

export type TrustCenterTabId = "security" | "verify" | "status" | "dpa";

const TRUST_CENTER_TABS: readonly {
  readonly id: TrustCenterTabId;
  readonly href: string;
  readonly label: string;
}[] = [
  { id: "security", href: "/security", label: "Security Architecture" },
  { id: "verify", href: "/verify", label: "Verification Tools" },
  { id: "status", href: "/status", label: "System Status" },
  { id: "dpa", href: "/legal/dpa", label: "DPA & Privacy" },
];

export function TrustCenterHeader({
  breadcrumbs,
  title,
  description,
  activeTab,
  maxWidth = "6xl",
}: {
  readonly breadcrumbs: readonly BreadcrumbItem[];
  readonly title: string;
  readonly description: string;
  readonly activeTab: TrustCenterTabId;
  readonly maxWidth?: "4xl" | "6xl";
}) {
  const widthClass = maxWidth === "4xl" ? "max-w-4xl" : "max-w-6xl";
  return (
    <section className="gw-hero-grid border-b border-border bg-surface">
      <div className={`mx-auto w-full ${widthClass} px-4 py-10 sm:px-6 sm:py-14 lg:py-16`}>
        <MarketingBreadcrumbs items={breadcrumbs} className="mb-3 sm:mb-4" />
        <h1 className="font-display text-[1.85rem] leading-[1.12] font-semibold tracking-[-0.03em] text-fg sm:text-4xl">
          {title}
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-fg-secondary sm:text-base">
          {description}
        </p>

        <nav
          aria-label="Trust center sections"
          className="mt-7 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface-subtle/80 p-1 sm:inline-flex sm:w-auto sm:flex-wrap sm:items-center"
        >
          {TRUST_CENTER_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                aria-current={isActive ? "page" : undefined}
                className={`rounded-lg px-3 py-2 text-center text-xs transition-all sm:px-3.5 sm:py-1.5 ${
                  isActive
                    ? "bg-surface font-semibold text-fg shadow-2xs ring-1 ring-border"
                    : "font-medium text-fg-secondary hover:text-fg"
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </section>
  );
}

interface MarketingSectionProps {
  readonly id?: string;
  readonly copyableAnchor?: boolean;
  readonly tone?: "white" | "canvas" | "warm";
  readonly eyebrow?: string;
  readonly title?: string;
  readonly description?: string;
  readonly children: ReactNode;
}

export function MarketingSection({
  id,
  copyableAnchor = false,
  tone = "canvas",
  eyebrow,
  title,
  description,
  children,
}: MarketingSectionProps) {
  const bgClass =
    tone === "white"
      ? "border-b border-border bg-surface"
      : "border-b border-border bg-canvas";

  return (
    <section
      id={id}
      className={`${id ? "scroll-mt-20 " : ""}${bgClass}`}
    >
      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
        <RevealOnScroll>
          {(eyebrow || title || description) && (
            <div className="max-w-2xl space-y-2">
              {eyebrow && (
                <p className="text-xs font-semibold text-accent">
                  {eyebrow}
                </p>
              )}
              {title && (
                <h2 className="font-display text-2xl font-semibold tracking-[-0.025em] text-fg sm:text-3xl">
                  {title}
                  {copyableAnchor && id && (
                    <SectionAnchorCopyButton sectionId={id} label={title} />
                  )}
                </h2>
              )}
              {description && (
                <p className="text-sm leading-relaxed text-fg-secondary sm:text-base">
                  {description}
                </p>
              )}
            </div>
          )}
          <div className={eyebrow || title || description ? "mt-7 sm:mt-10" : undefined}>
            {children}
          </div>
        </RevealOnScroll>
      </div>
    </section>
  );
}

interface FeatureSplitProps {
  readonly eyebrow?: string;
  readonly title: string;
  readonly description: string;
  readonly bullets: readonly string[];
  readonly visual: ReactNode;
  readonly reverse?: boolean;
  readonly cta?: HeroCta;
}

export function FeatureSplit({
  eyebrow,
  title,
  description,
  bullets,
  visual,
  reverse = false,
  cta,
}: FeatureSplitProps) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
      <div
        className={`min-w-0 space-y-4 lg:col-span-6 ${reverse ? "lg:order-2" : ""}`}
      >
        {eyebrow && (
          <p className="text-xs font-medium text-accent">{eyebrow}</p>
        )}
        <h3 className="font-display text-2xl font-semibold tracking-[-0.025em] text-fg">
          {title}
        </h3>
        <p className="text-sm leading-relaxed text-fg-secondary sm:text-base">
          {description}
        </p>
        <ul className="space-y-3 pt-2 text-sm text-fg-secondary">
          {bullets.map((bullet) => (
            <li key={bullet} className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <CheckIcon className="h-3.5 w-3.5" />
              </span>
              <span>{bullet}</span>
            </li>
          ))}
        </ul>
        {cta && (
          <div className="pt-2">
            <Link
              href={cta.href}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
            >
              <span>{cta.label}</span>
              <ArrowRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </div>

      <div className={`min-w-0 lg:col-span-6 ${reverse ? "lg:order-1" : ""}`}>
        {visual}
      </div>
    </div>
  );
}

interface MarketingCtaBandProps {
  readonly title: string;
  readonly description: string;
  readonly primaryCta: HeroCta;
  readonly secondaryCta?: HeroCta;
  readonly tertiaryCta?: HeroCta;
}

export function MarketingCtaBand({
  title,
  description,
  primaryCta,
  secondaryCta,
  tertiaryCta,
}: MarketingCtaBandProps) {
  return (
    <section className="gw-canvas-grid bg-canvas">
      <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
        <RevealOnScroll>
          <div className="rounded-2xl border border-border border-t-2 border-t-accent bg-surface px-6 py-8 gw-shadow-hero sm:px-12 sm:py-12">
            <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center lg:gap-8">
              <div className="max-w-xl space-y-2.5 sm:space-y-3">
                <h2 className="font-display text-2xl font-semibold tracking-[-0.025em] text-fg sm:text-3xl">
                  {title}
                </h2>
                <p className="text-sm leading-relaxed text-fg-secondary sm:text-base">
                  {description}
                </p>
              </div>

            <div className="flex w-full shrink-0 flex-col items-stretch gap-3 sm:w-auto sm:items-start lg:items-end">
              <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                <Link
                  href={primaryCta.href}
                  className={`${buttonStyles({ variant: "primary", size: "lg" })} w-full justify-center sm:w-auto`}
                >
                  <span>{primaryCta.label}</span>
                  <ArrowRightIcon className="h-4 w-4" />
                </Link>
                {secondaryCta && (
                  <Link
                    href={secondaryCta.href}
                    className={`${buttonStyles({ variant: "secondary", size: "lg" })} w-full justify-center sm:w-auto`}
                  >
                    {secondaryCta.label}
                  </Link>
                )}
              </div>
              {tertiaryCta && (
                <Link
                  href={tertiaryCta.href}
                  className="inline-flex items-center gap-1.5 self-center text-xs font-medium text-accent transition-colors hover:text-accent-hover hover:underline sm:self-start lg:self-end"
                >
                  <span>{tertiaryCta.label}</span>
                  <ArrowRightIcon className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>
        </div>
        </RevealOnScroll>
      </div>
    </section>
  );
}
