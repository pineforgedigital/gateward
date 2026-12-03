"use client";

import { useOptionalRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { ArrowRightIcon, SendIcon } from "@/components/ui";
import { RECIPIENT_MESSAGES } from "@/lib/i18n/recipient";
import { CONVERSION_SIGNUP_HREF } from "@/lib/transfers/conversion-hook";

interface SendSomethingBackCalloutProps {
  className?: string;
}

export function SendSomethingBackCallout({
  className = "",
}: SendSomethingBackCalloutProps) {
  const localeCtx = useOptionalRecipientLocale();
  const c = (localeCtx?.t ?? RECIPIENT_MESSAGES.en).reveal.conversionHook;

  return (
    <aside
      aria-label={c.heading}
      className={`rounded-xl border border-border bg-surface-subtle p-4 ${className}`.trim()}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <SendIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-fg">{c.heading}</p>
            <p className="text-xs leading-relaxed text-fg-secondary">
              {c.body}
            </p>
          </div>
        </div>
        <a
          href={CONVERSION_SIGNUP_HREF}
          className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-fg transition-colors hover:border-accent/40 hover:text-accent sm:w-auto"
        >
          <span>{c.cta}</span>
          <ArrowRightIcon className="h-3.5 w-3.5" />
        </a>
      </div>
    </aside>
  );
}
