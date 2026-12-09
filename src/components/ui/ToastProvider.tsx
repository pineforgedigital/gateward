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
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  CloseIcon,
  InfoIcon,
} from "@/components/ui/icons";

export type ToastVariant = "info" | "success" | "warning" | "error";

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastInput, "title" | "variant">> {
  id: number;
  description?: string;
}

interface ToastContextValue {
  toast: (input: ToastInput) => number;
  dismiss: (id: number) => void;
  success: (title: string, description?: string) => number;
  error: (title: string, description?: string) => number;
  warning: (title: string, description?: string) => number;
  info: (title: string, description?: string) => number;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_BORDER: Record<ToastVariant, string> = {
  info: "border-info/30",
  success: "border-success/30",
  warning: "border-warning/30",
  error: "border-danger/30",
};

function renderToastIcon(variant: ToastVariant) {
  if (variant === "success") {
    return (
      <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-success-fg" />
    );
  }
  if (variant === "warning") {
    return (
      <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-warning-fg" />
    );
  }
  if (variant === "error") {
    return (
      <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-danger-fg" />
    );
  }
  return <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-info-fg" />;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    ({ title, description, variant = "info", durationMs = 4500 }: ToastInput) => {
      const id = nextIdRef.current;
      nextIdRef.current += 1;

      setToasts((prev) => [
        ...prev.slice(-3),
        { id, title, description, variant },
      ]);

      if (durationMs > 0) {
        const timer = window.setTimeout(() => {
          dismiss(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      toast,
      dismiss,
      success: (title, description) =>
        toast({ title, description, variant: "success" }),
      error: (title, description) =>
        toast({ title, description, variant: "error" }),
      warning: (title, description) =>
        toast({ title, description, variant: "warning" }),
      info: (title, description) =>
        toast({ title, description, variant: "info" }),
    }),
    [toast, dismiss],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-full sm:max-w-sm"
      >
        {toasts.map((item) => (
          <div
            key={item.id}
            role={item.variant === "error" ? "alert" : "status"}
            aria-atomic="true"
            className={`gw-animate-panel pointer-events-auto flex items-start justify-between gap-3 rounded-xl border bg-surface p-4 text-xs gw-shadow-elevated ${TOAST_BORDER[item.variant]}`}
          >
            <div className="flex min-w-0 items-start gap-2.5">
              {renderToastIcon(item.variant)}
              <div className="min-w-0 space-y-0.5">
                <p className="font-semibold text-fg">{item.title}</p>
                {item.description && (
                  <p className="leading-relaxed text-fg-secondary">
                    {item.description}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss toast"
              className="cursor-pointer rounded p-1 text-muted hover:bg-elevated hover:text-fg"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
