"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  RECIPIENT_LOCALE_LABELS,
  RECIPIENT_LOCALE_STORAGE_KEY,
  RECIPIENT_LOCALES,
  RECIPIENT_MESSAGES,
  resolveInitialRecipientLocale,
  type RecipientLocale,
  type RecipientMessages,
} from "@/lib/i18n/recipient";

interface RecipientLocaleContextValue {
  readonly locale: RecipientLocale;
  readonly setLocale: (next: RecipientLocale) => void;
  readonly t: RecipientMessages;
}

const RecipientLocaleContext = createContext<RecipientLocaleContextValue | null>(
  null,
);

function readStoredLocaleSafe(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(RECIPIENT_LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredLocaleSafe(locale: RecipientLocale): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RECIPIENT_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore SecurityError / quota errors in strict browser privacy modes.
  }
}

export function RecipientLocaleProvider({
  initialLocale,
  children,
}: {
  readonly initialLocale?: RecipientLocale;
  readonly children: ReactNode;
}) {
  // Always start on initialLocale (or "en") during SSR and initial hydration to avoid mismatch.
  const [locale, setLocaleState] = useState<RecipientLocale>(
    initialLocale ?? "en",
  );
  const hasUserSelectedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    if (initialLocale) {
      if (typeof document !== "undefined") {
        document.documentElement.lang = initialLocale;
      }
      return;
    }

    const stored = readStoredLocaleSafe();
    const browserLanguages =
      typeof navigator !== "undefined"
        ? navigator.languages && navigator.languages.length > 0
          ? navigator.languages
          : navigator.language
            ? [navigator.language]
            : []
        : [];
    const resolved = resolveInitialRecipientLocale(stored, browserLanguages);

    queueMicrotask(() => {
      if (cancelled || hasUserSelectedRef.current) return;
      setLocaleState(resolved);
      if (typeof document !== "undefined") {
        document.documentElement.lang = resolved;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [initialLocale]);

  const setLocale = useCallback((next: RecipientLocale) => {
    hasUserSelectedRef.current = true;
    setLocaleState(next);
    writeStoredLocaleSafe(next);
    if (typeof document !== "undefined") {
      document.documentElement.lang = next;
    }
  }, []);

  const value = useMemo<RecipientLocaleContextValue>(
    () => ({
      locale,
      setLocale,
      t: RECIPIENT_MESSAGES[locale],
    }),
    [locale, setLocale],
  );

  return (
    <RecipientLocaleContext.Provider value={value}>
      {children}
    </RecipientLocaleContext.Provider>
  );
}

/**
 * Returns the active recipient locale context (throws outside PortalShell).
 */
export function useRecipientLocale(): RecipientLocaleContextValue {
  const ctx = useContext(RecipientLocaleContext);
  if (!ctx) {
    throw new Error(
      "useRecipientLocale must be used within RecipientLocaleProvider",
    );
  }
  return ctx;
}

/**
 * Returns the active recipient locale context when inside a guest portal, or
 * null when used inside authenticated `/app/*` views (allowing safe fallback).
 */
export function useOptionalRecipientLocale(): RecipientLocaleContextValue | null {
  return useContext(RecipientLocaleContext);
}

export function RecipientLanguageSwitcher() {
  const { locale, setLocale, t } = useRecipientLocale();

  return (
    <div className="inline-flex items-center">
      <label htmlFor="gw-recipient-locale" className="sr-only">
        {t.shell.languageLabel}
      </label>
      <select
        id="gw-recipient-locale"
        aria-label={t.shell.languageLabel}
        value={locale}
        onChange={(e) => setLocale(e.target.value as RecipientLocale)}
        className="h-9 cursor-pointer rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-fg-secondary shadow-2xs transition-colors hover:border-border-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {RECIPIENT_LOCALES.map((code) => (
          <option key={code} value={code}>
            {RECIPIENT_LOCALE_LABELS[code]}
          </option>
        ))}
      </select>
    </div>
  );
}
