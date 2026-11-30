"use client";

import { CopyButton } from "@/components/ui";
import {
  buildRequestNewLinkMessage,
  type RecoveryResourceKind,
} from "@/lib/transfers/recovery-message";

interface RequestNewLinkHelperProps {
  kind: RecoveryResourceKind;
  resourceId?: string | null;
  reason: "missing_key" | "unavailable";
}

export function RequestNewLinkHelper({
  kind,
  resourceId = null,
  reason,
}: RequestNewLinkHelperProps) {
  const message = buildRequestNewLinkMessage({
    kind,
    resourceId,
    reason,
  });

  return (
    <div className="mt-5 space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg">
            Need a new link from the sender?
          </p>
          <p className="text-xs leading-relaxed text-fg-secondary">
            For your privacy, Gateward does not store who sent this link. Copy
            this ready-to-send note and paste it into your email or chat.
          </p>
        </div>
        <CopyButton
          value={message}
          label="Copy request message"
          copiedLabel="Copied message"
          variant="secondary"
          size="sm"
        />
      </div>

      <details className="text-xs text-muted">
        <summary className="cursor-pointer select-none font-medium text-fg-secondary hover:text-fg">
          Preview message text
        </summary>
        <p className="mt-2 rounded-lg border border-border bg-surface p-3 leading-relaxed text-fg-secondary">
          {message}
        </p>
      </details>
    </div>
  );
}
