"use client";

import { useEffect, useState } from "react";
import { formatExpirationPreview } from "@/lib/transfers/email-ready-block";

/**
 * Computes a local-time expiration preview strictly on the client so SSR
 * never produces timezone hydration mismatches.
 */
export function useExpirationPreview(
  ttlSeconds: number,
  burnAfterView = false,
): string | null {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      setLabel(
        formatExpirationPreview(ttlSeconds, Date.now(), { burnAfterView }),
      );
    };
    update();
    const timer = window.setInterval(update, 60_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [ttlSeconds, burnAfterView]);

  return label;
}
