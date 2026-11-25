"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  buildPreferenceCookieString,
  THEME_COOKIE_NAME,
  type ThemePreference,
} from "@/lib/ui/theme";

interface ThemeContextValue {
  theme: ThemePreference;
  setTheme: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

interface ThemeProviderProps {
  initialTheme: ThemePreference;
  children: ReactNode;
}

export function ThemeProvider({ initialTheme, children }: ThemeProviderProps) {
  const [theme, setThemeState] = useState<ThemePreference>(initialTheme);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: light)")
        : null;

    const syncDarkClass = () => {
      const isDark =
        theme === "dark" || (theme === "system" && !(mediaQuery?.matches ?? false));
      root.classList.toggle("dark", isDark);
    };

    syncDarkClass();

    if (theme === "system" && mediaQuery) {
      mediaQuery.addEventListener("change", syncDarkClass);
      return () => {
        mediaQuery.removeEventListener("change", syncDarkClass);
      };
    }

    return undefined;
  }, [theme]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    if (typeof document !== "undefined") {
      const isHttps =
        typeof window !== "undefined" && window.location.protocol === "https:";
      document.cookie = buildPreferenceCookieString(
        THEME_COOKIE_NAME,
        next,
        isHttps,
      );
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, setTheme }),
    [theme, setTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
