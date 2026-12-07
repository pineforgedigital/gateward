import Link from "next/link";
import type { ReactNode } from "react";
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
  readonly eyebrow: string;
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
    <section className="border-b border-border/80 bg-surface gw-hero-backdrop">
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
        <div
          className={
            visual
              ? "grid items-center gap-10 lg:grid-cols-12 lg:gap-12"
              : "max-w-3xl"
          }
        >
          <div className={visual ? "lg:col-span-6" : undefined}>
            {breadcrumbs && breadcrumbs.length > 0 && (
              <MarketingBreadcrumbs items={breadcrumbs} className="mb-4" />
            )}
            <p className="text-sm font-medium text-accent">{eyebrow}</p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-fg sm:text-5xl sm:leading-[1.12]">
              {title}
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-fg-secondary">
              {description}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href={primaryCta.href}
                className={buttonStyles({ variant: "primary", size: "lg" })}
              >
                <span>{primaryCta.label}</span>
                <ArrowRightIcon className="h-4 w-4" />
              </Link>
              {secondaryCta && (
                <Link
                  href={secondaryCta.href}
                  className={buttonStyles({ variant: "secondary", size: "lg" })}
                >
                  {secondaryCta.label}
                </Link>
              )}
            </div>
          </div>

          {visual && <div className="lg:col-span-6">{visual}</div>}
        </div>

        {trustBar && trustBar.length > 0 && (
          <dl className="mt-14 grid gap-6 border-t border-border pt-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-border">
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
                <dt className="text-xs font-medium text-muted">{item.label}</dt>
                <dd className="mt-1 font-display text-sm font-semibold text-fg">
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

interface MarketingSectionProps {
  readonly id?: string;
  readonly tone?: "white" | "canvas";
  readonly eyebrow?: string;
  readonly title?: string;
  readonly description?: string;
  readonly children: ReactNode;
}

export function MarketingSection({
  id,
  tone = "canvas",
  eyebrow,
  title,
  description,
  children,
}: MarketingSectionProps) {
  const bgClass =
    tone === "white"
      ? "border-b border-border/80 bg-surface"
      : "border-b border-border/80 bg-canvas";

  return (
    <section id={id} className={bgClass}>
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
        {(eyebrow || title || description) && (
          <div className="max-w-2xl space-y-2.5">
            {eyebrow && (
              <p className="text-xs font-medium text-accent">{eyebrow}</p>
            )}
            {title && (
              <h2 className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
                {title}
              </h2>
            )}
            {description && (
              <p className="text-sm leading-relaxed text-fg-secondary sm:text-base">
                {description}
              </p>
            )}
          </div>
        )}
        <div className={eyebrow || title || description ? "mt-10" : undefined}>
          {children}
        </div>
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
        className={`space-y-4 lg:col-span-6 ${reverse ? "lg:order-2" : ""}`}
      >
        {eyebrow && (
          <p className="text-xs font-medium text-accent">{eyebrow}</p>
        )}
        <h3 className="font-display text-2xl font-semibold tracking-tight text-fg">
          {title}
        </h3>
        <p className="text-sm leading-relaxed text-fg-secondary sm:text-base">
          {description}
        </p>
        <ul className="space-y-2.5 pt-2 text-sm text-fg-secondary">
          {bullets.map((bullet) => (
            <li key={bullet} className="flex items-start gap-2.5">
              <CheckIcon className="mt-1 h-4 w-4 shrink-0 text-accent" />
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

      <div className={`lg:col-span-6 ${reverse ? "lg:order-1" : ""}`}>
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
    <section className="bg-canvas">
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
        <div className="flex flex-col items-start justify-between gap-8 rounded-2xl bg-fg px-8 py-12 text-white gw-shadow-elevated lg:flex-row lg:items-center lg:px-12 lg:py-14">
          <div className="max-w-2xl space-y-2.5">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {title}
            </h2>
            <p className="text-sm leading-relaxed text-white/80">
              {description}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <Link
              href={primaryCta.href}
              className={buttonStyles({ variant: "primary", size: "lg" })}
            >
              {primaryCta.label}
            </Link>
            {secondaryCta && (
              <Link
                href={secondaryCta.href}
                className="inline-flex h-10.5 items-center justify-center rounded-lg border border-white/25 bg-white/10 px-5 text-sm font-medium text-white transition-colors hover:bg-white/20"
              >
                {secondaryCta.label}
              </Link>
            )}
            {tertiaryCta && (
              <Link
                href={tertiaryCta.href}
                className="inline-flex h-10.5 items-center justify-center rounded-lg px-4 text-sm font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
              >
                {tertiaryCta.label}
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
