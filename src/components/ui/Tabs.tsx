"use client";

import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

export interface TabItem {
  id: string;
  label: string;
  badge?: ReactNode;
  content: ReactNode;
}

export interface TabsProps {
  items: readonly TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (tabId: string) => void;
  ariaLabel?: string;
  wrap?: boolean;
  className?: string;
}

export function Tabs({
  items,
  value,
  defaultValue,
  onChange,
  ariaLabel = "Sections",
  wrap = false,
  className = "",
}: TabsProps) {
  const baseId = useId();
  const [internalValue, setInternalValue] = useState(
    defaultValue ?? items[0]?.id ?? "",
  );
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const activeId = value ?? internalValue;
  const activeItem = items.find((item) => item.id === activeId) ?? items[0];

  function selectTab(nextId: string) {
    if (value === undefined) {
      setInternalValue(nextId);
    }
    onChange?.(nextId);
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (items.length === 0) return;

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % items.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const target = items[nextIndex];
      if (target) {
        selectTab(target.id);
        tabRefs.current[nextIndex]?.focus();
      }
    }
  }

  return (
    <div className={`space-y-5 ${className}`}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={
          wrap
            ? "flex flex-wrap items-center gap-2 border-b border-border pb-3"
            : "flex items-center gap-6 overflow-x-auto border-b border-border"
        }
      >
        {items.map((item, idx) => {
          const isSelected = activeItem?.id === item.id;
          const tabDomId = `${baseId}-tab-${item.id}`;
          const panelDomId = `${baseId}-panel-${item.id}`;
          const tabClassName = wrap
            ? `inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors sm:text-sm ${
                isSelected
                  ? "border-accent/40 bg-accent-soft text-accent"
                  : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
              }`
            : `-mb-px inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 pb-2.5 text-sm font-medium tabular-nums transition-colors ${
                isSelected
                  ? "border-accent text-accent"
                  : "border-transparent text-muted hover:border-border-strong hover:text-fg"
              }`;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={tabDomId}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={panelDomId}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => selectTab(item.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={tabClassName}
            >
              <span>{item.label}</span>
              {item.badge}
            </button>
          );
        })}
      </div>

      {activeItem && (
        <div
          id={`${baseId}-panel-${activeItem.id}`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${activeItem.id}`}
        >
          {activeItem.content}
        </div>
      )}
    </div>
  );
}
