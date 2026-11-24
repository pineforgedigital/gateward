"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ClipboardAutoClearStatus =
  | "idle"
  | "counting"
  | "cleared"
  | "focus_blocked";

export function useClipboardAutoClear(durationSeconds: number = 30) {
  const [status, setStatus] = useState<ClipboardAutoClearStatus>("idle");
  const [secondsLeft, setSecondsLeft] = useState<number>(durationSeconds);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const intervalRef = useRef<number | null>(null);
  const hasActiveSecretRef = useRef(false);

  const stopTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const attemptClipboardWipe = useCallback(async (updateState: boolean) => {
    stopTimer();
    if (!hasActiveSecretRef.current) return;
    try {
      await navigator.clipboard.writeText("");
      hasActiveSecretRef.current = false;
      if (updateState) {
        setSecondsLeft(0);
        setStatus("cleared");
      }
    } catch {
      if (updateState) {
        setSecondsLeft(0);
        setStatus("focus_blocked");
      }
    }
  }, [stopTimer]);

  const clearNow = useCallback(async () => {
    hasActiveSecretRef.current = true;
    await attemptClipboardWipe(true);
  }, [attemptClipboardWipe]);

  const copyWithAutoClear = useCallback(
    async (text: string): Promise<boolean> => {
      stopTimer();
      setErrorMessage(null);
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        setErrorMessage(
          "Clipboard write was blocked by your browser. Select and copy manually.",
        );
        return false;
      }

      hasActiveSecretRef.current = true;
      setSecondsLeft(durationSeconds);
      setStatus("counting");

      let remaining = durationSeconds;
      intervalRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          void attemptClipboardWipe(true);
        } else {
          setSecondsLeft(remaining);
        }
      }, 1000);

      return true;
    },
    [attemptClipboardWipe, durationSeconds, stopTimer],
  );

  const resetClipboardStatus = useCallback(() => {
    stopTimer();
    hasActiveSecretRef.current = false;
    setSecondsLeft(durationSeconds);
    setStatus("idle");
    setErrorMessage(null);
  }, [durationSeconds, stopTimer]);

  useEffect(() => {
    const onPageHide = () => {
      if (hasActiveSecretRef.current) {
        navigator.clipboard?.writeText("").catch(() => undefined);
        hasActiveSecretRef.current = false;
      }
      stopTimer();
    };

    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (hasActiveSecretRef.current) {
        navigator.clipboard?.writeText("").catch(() => undefined);
        hasActiveSecretRef.current = false;
      }
      stopTimer();
    };
  }, [stopTimer]);

  return {
    status,
    secondsLeft,
    errorMessage,
    copyWithAutoClear,
    clearNow,
    resetClipboardStatus,
  };
}
