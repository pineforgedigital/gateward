"use client";

import type { ReactNode } from "react";
import {
  ReportAbuseModal,
  type ReportAbuseTarget,
} from "@/components/abuse/ReportAbuseModal";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import {
  RecipientLanguageSwitcher,
  RecipientLocaleProvider,
  useRecipientLocale,
} from "@/components/i18n/RecipientLocaleProvider";
import { LockIcon, ShieldIcon } from "@/components/ui";
import type { PortalBadgeKey } from "@/lib/i18n/recipient";
import { LEGAL_REPORT_ABUSE_MAILTO } from "@/lib/legal/config";
import type { BrandingConfig } from "@/lib/settings/branding";

interface PortalShellFrameProps {
  readonly branding: BrandingConfig | null;
  readonly badgeLabel: string;
  readonly badgeKey?: PortalBadgeKey;
  readonly customHostname?: string | null;
  readonly reportTarget?: ReportAbuseTarget | null;
  readonly children: ReactNode;
}

function PortalShellInner({
  branding,
  badgeLabel,
  badgeKey,
  customHostname = null,
  reportTarget = null,
  children,
}: PortalShellFrameProps) {
  const { t } = useRecipientLocale();
  const localizedBadge = badgeKey ? t.shell.badges[badgeKey] : badgeLabel;

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg focus:shadow-lg"
      >
        {t.shell.skipToMain}
      </a>

      <div className="w-full">
        <BrandedPortalHeader
          branding={branding}
          badgeLabel={localizedBadge}
          customHostname={customHostname}
          rightSlot={<RecipientLanguageSwitcher />}
        />

        <div className="mx-auto mt-3 flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-border/80 bg-surface/85 px-3.5 py-2 text-[11px] text-fg-secondary shadow-2xs">
          <span className="inline-flex items-center gap-1.5">
            <ShieldIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>{t.shell.trustBanner}</span>
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-fg">
            <LockIcon className="h-3 w-3 text-accent" />
            <span>{t.shell.privatePortal}</span>
          </span>
        </div>

        <main
          id="main-content"
          tabIndex={-1}
          className="gw-animate-in mx-auto my-5 w-full max-w-3xl focus:outline-none sm:my-8"
        >
          {children}
        </main>
      </div>

      <footer className="mx-auto flex w-full max-w-3xl flex-col gap-3 border-t border-border pt-6 text-xs text-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{t.shell.footerBrand}</span>
          <div className="flex flex-wrap items-center gap-3">
            <span>{t.shell.footerRetention}</span>
            {reportTarget ? (
              <ReportAbuseModal target={reportTarget} />
            ) : (
              <a
                href={LEGAL_REPORT_ABUSE_MAILTO}
                className="text-muted underline transition-colors hover:text-fg"
              >
                {t.shell.reportAbuse}
              </a>
            )}
          </div>
        </div>
        <nav
          aria-label="Portal legal links"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]"
        >
          <a
            href="/legal/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-fg hover:underline"
          >
            {t.shell.legalTerms}
            <span className="sr-only"> {t.shell.opensNewTab}</span>
          </a>
          <a
            href="/legal/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-fg hover:underline"
          >
            {t.shell.legalPrivacy}
            <span className="sr-only"> {t.shell.opensNewTab}</span>
          </a>
          <a
            href="/legal/acceptable-use"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-fg hover:underline"
          >
            {t.shell.legalAcceptableUse}
            <span className="sr-only"> {t.shell.opensNewTab}</span>
          </a>
        </nav>
      </footer>
    </>
  );
}

export function PortalShellFrame(props: PortalShellFrameProps) {
  return (
    <RecipientLocaleProvider>
      <PortalShellInner {...props} />
    </RecipientLocaleProvider>
  );
}
