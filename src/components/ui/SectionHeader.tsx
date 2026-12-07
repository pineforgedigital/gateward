import type { ReactNode } from "react";

export interface SectionHeaderProps {
  eyebrow?: string;
  title: string;
  titleAddon?: ReactNode;
  description?: string;
  actions?: ReactNode;
  as?: "h1" | "h2";
  className?: string;
}

export function SectionHeader({
  eyebrow,
  title,
  titleAddon,
  description,
  actions,
  as = "h1",
  className = "",
}: SectionHeaderProps) {
  const HeadingTag = as;

  return (
    <div
      className={`flex flex-col gap-4 border-b border-warm-border/80 pb-6 sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      <div className="min-w-0 space-y-1.5">
        {eyebrow && (
          <p className="text-xs font-medium text-accent">{eyebrow}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <HeadingTag className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-[26px]">
            {title}
          </HeadingTag>
          {titleAddon}
        </div>
        {description && (
          <p className="max-w-2xl text-sm leading-relaxed text-fg-secondary">
            {description}
          </p>
        )}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
