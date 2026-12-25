import type { ReactNode } from "react";
import type { ReportAbuseTarget } from "@/components/abuse/ReportAbuseModal";
import { PortalShellFrame } from "@/components/branding/PortalShellFrame";
import { MaintenanceWatcher } from "@/components/shared/MaintenanceWatcher";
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
    <div className="gw-portal-wash flex min-h-screen flex-col overflow-x-clip bg-canvas text-fg">
      {brandAccentCss && <style nonce={nonce}>{brandAccentCss}</style>}
      <MaintenanceWatcher />
      <div className="flex flex-1 flex-col justify-between px-3 py-6 sm:px-6 sm:py-10">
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
    </div>
  );
}
