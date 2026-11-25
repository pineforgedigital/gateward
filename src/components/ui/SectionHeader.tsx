import type { ReactNode } from "react";

export interface SectionHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  as?: "h1" | "h2";
  className?: string;
}

export function SectionHeader({
  eyebrow,
  title,
  description,
  actions,
  as = "h1",
  className = "",
}: SectionHeaderProps) {
  const HeadingTag = as;

  return (
    <div
      className={`flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      <div className="min-w-0 space-y-1">
        {eyebrow && (
          <p className="font-mono text-[11px] font-medium tracking-widest text-accent uppercase">
            {eyebrow}
          </p>
        )}
        <HeadingTag className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">
          {title}
        </HeadingTag>
        {description && (
          <p className="max-w-2xl text-sm leading-relaxed text-fg-secondary">
            {description}
          </p>
        )}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
