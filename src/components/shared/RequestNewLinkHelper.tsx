"use client";

import { useOptionalRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { CopyButton } from "@/components/ui";
import { RECIPIENT_MESSAGES } from "@/lib/i18n/recipient";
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
  const localeCtx = useOptionalRecipientLocale();
  const locale = localeCtx?.locale ?? "en";
  const t = localeCtx?.t ?? RECIPIENT_MESSAGES.en;

  const message = buildRequestNewLinkMessage({
    kind,
    resourceId,
    reason,
    locale,
  });

  return (
    <div className="mt-5 space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg">{t.recovery.heading}</p>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {t.recovery.description}
          </p>
        </div>
        <CopyButton
          value={message}
          label={t.recovery.copyButton}
          copiedLabel={t.recovery.copiedButton}
          variant="secondary"
          size="sm"
        />
      </div>

      <details className="text-xs text-muted">
        <summary className="cursor-pointer select-none font-medium text-fg-secondary hover:text-fg">
          {t.recovery.previewToggle}
        </summary>
        <p className="mt-2 rounded-lg border border-border bg-surface p-3 leading-relaxed text-fg-secondary">
          {message}
        </p>
      </details>
    </div>
  );
}
