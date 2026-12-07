import type { ReactNode } from "react";
import type { ReportAbuseTarget } from "@/components/abuse/ReportAbuseModal";
import { PortalShellFrame } from "@/components/branding/PortalShellFrame";
import type { PortalBadgeKey } from "@/lib/i18n/recipient";
import type { BrandingConfig } from "@/lib/settings/branding";

interface PortalShellProps {
  branding: BrandingConfig | null;
  brandAccentCss: string | null;
  nonce?: string;
  badgeLabel: string;
  badgeKey?: PortalBadgeKey;
  customHostname?: string | null;
  reportTarget?: ReportAbuseTarget | null;
  children: ReactNode;
}

export function PortalShell({
  branding,
  brandAccentCss,
  nonce,
  badgeLabel,
  badgeKey,
  customHostname = null,
  reportTarget = null,
  children,
}: PortalShellProps) {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-warm-canvas px-3 py-6 text-fg sm:px-6 sm:py-10">
      {brandAccentCss && <style nonce={nonce}>{brandAccentCss}</style>}
      <PortalShellFrame
        branding={branding}
        badgeLabel={badgeLabel}
        badgeKey={badgeKey}
        customHostname={customHostname}
        reportTarget={reportTarget}
      >
        {children}
      </PortalShellFrame>
    </div>
  );
}
