"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { isSentinelRouteActive } from "@/lib/operator/navigation";

export interface SentinelSubNavLinkItem {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly exact?: boolean;
  readonly badge?: ReactNode;
  readonly icon?: ReactNode;
}

export interface SentinelSubNavTabItem {
  readonly id: string;
  readonly label: string;
  readonly panelId?: string;
  readonly badge?: ReactNode;
  readonly icon?: ReactNode;
}

export type SentinelSubNavProps =
  | {
      readonly mode: "links";
      readonly items: readonly SentinelSubNavLinkItem[];
      readonly ariaLabel?: string;
      readonly actions?: ReactNode;
      readonly className?: string;
    }
  | {
      readonly mode: "tabs";
      readonly items: readonly SentinelSubNavTabItem[];
      readonly activeId: string;
      readonly onSelect: (id: string) => void;
      readonly tabIdPrefix?: string;
      readonly ariaLabel?: string;
      readonly actions?: ReactNode;
      readonly className?: string;
    };

/**
 * Reusable horizontal sub-navigation strip for Gateward Sentinel modules,
 * supporting both route-based Next.js links and keyboard-accessible state tabs.
 */
export function SentinelSubNav(props: SentinelSubNavProps) {
  const pathname = usePathname();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const {
    ariaLabel = "Sentinel section navigation",
    actions,
    className = "",
  } = props;

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (props.mode !== "tabs" || props.items.length === 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % props.items.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + props.items.length) % props.items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = props.items.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const target = props.items[nextIndex];
      if (target) {
        props.onSelect(target.id);
        tabRefs.current[nextIndex]?.focus();
      }
    }
  }

  const itemClasses = (active: boolean) =>
    `-mb-px inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-1 pb-2.5 text-sm font-medium transition-colors ${
      active
        ? "border-accent text-accent"
        : "border-transparent text-fg-secondary hover:border-border-strong hover:text-fg"
    }`;

  return (
    <div
      className={`flex flex-col gap-3 border-b border-border sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      {props.mode === "links" ? (
        <nav
          aria-label={ariaLabel}
          className="flex items-center gap-5 overflow-x-auto"
        >
          {props.items.map((item) => {
            const active = isSentinelRouteActive(
              pathname,
              item.href,
              item.exact ?? false,
            );
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={itemClasses(active)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge}
              </Link>
            );
          })}
        </nav>
      ) : (
        <div
          role="tablist"
          aria-label={ariaLabel}
          className="flex items-center gap-5 overflow-x-auto"
        >
          {props.items.map((item, idx) => {
            const active = props.activeId === item.id;
            return (
              <button
                key={item.id}
                id={props.tabIdPrefix ? `${props.tabIdPrefix}-${item.id}` : undefined}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={item.panelId}
                tabIndex={active ? 0 : -1}
                onClick={() => props.onSelect(item.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={itemClasses(active)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge}
              </button>
            );
          })}
        </div>
      )}

      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 pb-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
