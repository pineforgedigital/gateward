import Link from "next/link";
import type { ReactNode } from "react";
import { RevealOnScroll } from "@/components/public/marketing/RevealOnScroll";
import {
  ArrowRightIcon,
  buttonStyles,
  CheckIcon,
  ChevronRightIcon,
  ShieldIcon,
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

const TRUST_DOT_CLASSES = [
  "bg-accent",
  "bg-sage",
  "bg-bronze",
  "bg-slate-accent",
] as const;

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
              <MarketingBreadcrumbs
                items={breadcrumbs}
                className="gw-animate-in mb-4"
              />
            )}
            <div className="gw-animate-in">
              <span className="inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent-soft/80 px-3 py-1 text-xs font-medium text-accent shadow-2xs">
                <span
                  aria-hidden="true"
                  className="gw-status-dot h-2 w-2 rounded-full bg-accent text-accent"
                />
                <span>{eyebrow}</span>
              </span>
            </div>
            <h1 className="gw-animate-in gw-animate-delay-1 mt-4 font-display text-3xl font-semibold tracking-tight text-fg sm:text-5xl sm:leading-[1.12]">
              {title}
            </h1>
            <p className="gw-animate-in gw-animate-delay-2 mt-5 max-w-xl text-base leading-relaxed text-fg-secondary">
              {description}
            </p>

            <div className="gw-animate-in gw-animate-delay-3 mt-8 flex flex-wrap items-center gap-3">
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

          {visual && (
            <div className="gw-animate-in gw-animate-delay-2 lg:col-span-6">
              <div className="gw-float-gentle">{visual}</div>
            </div>
          )}
        </div>

        {trustBar && trustBar.length > 0 && (
          <dl className="gw-animate-in gw-animate-delay-3 mt-14 grid gap-6 border-t border-border pt-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-border">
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
                <dt className="flex items-center gap-2 text-xs font-medium text-muted">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${TRUST_DOT_CLASSES[idx % TRUST_DOT_CLASSES.length]}`}
                  />
                  <span>{item.label}</span>
                </dt>
                <dd className="mt-1.5 font-display text-sm font-semibold text-fg">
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
  readonly tone?: "white" | "canvas" | "warm";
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
      : tone === "warm"
        ? "border-b border-warm-border/80 bg-warm-canvas"
        : "border-b border-border/80 bg-canvas";

  return (
    <section
      id={id}
      className={`${id ? "scroll-mt-20 " : ""}${bgClass}`}
    >
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
        <RevealOnScroll>
          {(eyebrow || title || description) && (
            <div className="max-w-2xl space-y-2.5">
              {eyebrow && (
                <p className="inline-flex items-center gap-2 text-xs font-semibold text-accent">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-accent"
                  />
                  <span>{eyebrow}</span>
                </p>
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
    <section className="bg-warm-canvas">
      <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:py-20">
        <RevealOnScroll>
          <div className="rounded-3xl border border-warm-border bg-surface gw-cta-backdrop px-7 py-10 gw-shadow-hero sm:px-12 sm:py-12">
            <div className="flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center">
            <div className="max-w-xl space-y-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sage/20 bg-sage-soft px-3 py-1 text-xs font-medium text-sage-fg">
                <ShieldIcon className="h-3.5 w-3.5" />
                <span>Encrypted in your browser · Zero client sign-up</span>
              </span>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
                {title}
              </h2>
              <p className="text-sm leading-relaxed text-fg-secondary sm:text-base">
                {description}
              </p>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-3 lg:items-end">
              <div className="flex flex-wrap items-center gap-3">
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
              {tertiaryCta && (
                <Link
                  href={tertiaryCta.href}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-accent transition-colors hover:text-accent-hover hover:underline"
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
