"use client";

import { useTheme } from "@/components/ui/ThemeProvider";
import { MonitorIcon, MoonIcon, SunIcon } from "@/components/ui/icons";
import type { ThemePreference } from "@/lib/ui/theme";

const THEME_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
}[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

function renderThemeIcon(value: ThemePreference) {
  if (value === "dark") return <MoonIcon className="h-3.5 w-3.5" />;
  if (value === "light") return <SunIcon className="h-3.5 w-3.5" />;
  return <MonitorIcon className="h-3.5 w-3.5" />;
}

export interface ThemeToggleProps {
  compact?: boolean;
  className?: string;
}

export function ThemeToggle({ compact = false, className = "" }: ThemeToggleProps) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      className={`inline-flex items-center rounded-md border border-border bg-surface-subtle p-0.5 ${className}`}
    >
      {THEME_OPTIONS.map((option) => {
        const selected = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={compact ? `${option.label} theme` : undefined}
            title={`${option.label} theme`}
            onClick={() => setTheme(option.value)}
            className={`inline-flex items-center gap-1.5 rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
              selected
                ? "bg-elevated text-fg shadow-xs ring-1 ring-border-strong"
                : "text-muted hover:text-fg"
            }`}
          >
            {renderThemeIcon(option.value)}
            {!compact && <span>{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
