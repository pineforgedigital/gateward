"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useOptionalRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { Badge, GatewardLogo } from "@/components/ui";
import { formatRecipientMessage, RECIPIENT_MESSAGES } from "@/lib/i18n/recipient";
import type { BrandingConfig } from "@/lib/settings/branding";

interface BrandedPortalHeaderProps {
  branding: BrandingConfig | null;
  badgeLabel: string;
  customHostname?: string | null;
  rightSlot?: ReactNode;
}

export function BrandedPortalHeader({
  branding,
  badgeLabel,
  customHostname = null,
  rightSlot,
}: BrandedPortalHeaderProps) {
  const localeCtx = useOptionalRecipientLocale();
  const t = localeCtx?.t ?? RECIPIENT_MESSAGES.en;
  const hasCustomIdentity = Boolean(
    branding && (branding.orgName || branding.brandLogoUrl),
  );

  return (
    <header className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface/95 px-4 py-3.5 gw-shadow-card backdrop-blur-sm sm:px-5">
      {hasCustomIdentity && branding ? (
        <div className="flex min-w-0 items-center gap-3">
          {branding.brandLogoUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={branding.brandLogoUrl}
                alt={
                  branding.orgName
                    ? formatRecipientMessage(t.shell.orgLogoAlt, {
                        orgName: branding.orgName,
                      })
                    : t.shell.orgLogoAltFallback
                }
                className="h-9 w-auto max-w-[140px] shrink-0 rounded-lg border border-border bg-surface object-contain p-1 shadow-2xs"
              />
            </>
          ) : (
            <GatewardLogo className="h-7 w-7 shrink-0" />
          )}

          <div className="min-w-0">
            <p className="truncate font-display text-sm font-semibold tracking-tight text-fg">
              {branding.orgName ?? t.shell.encryptedTransferFallback}
            </p>
            <p className="text-[11px] text-muted">
              {t.shell.securedBy}{" "}
              <span className="font-medium text-accent">Gateward</span>
            </p>
          </div>
        </div>
      ) : (
        <Link href="/" className="flex items-center gap-2.5">
          <GatewardLogo className="h-7 w-7 shrink-0" />
          <span className="font-display text-base font-semibold tracking-tight text-fg">
            Gateward
          </span>
        </Link>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {customHostname && (
          <Badge variant="accent" size="sm" dot>
            {formatRecipientMessage(t.shell.verifiedDomain, {
              hostname: customHostname,
            })}
          </Badge>
        )}
        <Badge variant="neutral" size="sm">
          {badgeLabel}
        </Badge>
        {rightSlot}
      </div>
    </header>
  );
}
