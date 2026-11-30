import type { ReactNode } from "react";
import { BrandedPortalHeader } from "@/components/branding/BrandedPortalHeader";
import { LockIcon, ShieldIcon } from "@/components/ui";
import type { BrandingConfig } from "@/lib/settings/branding";

interface PortalShellProps {
  branding: BrandingConfig | null;
  brandAccentCss: string | null;
  nonce?: string;
  badgeLabel: string;
  customHostname?: string | null;
  children: ReactNode;
}

export function PortalShell({
  branding,
  brandAccentCss,
  nonce,
  badgeLabel,
  customHostname = null,
  children,
}: PortalShellProps) {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-3 py-6 text-fg sm:px-6 sm:py-10">
      {brandAccentCss && <style nonce={nonce}>{brandAccentCss}</style>}

      <div className="w-full">
        <BrandedPortalHeader
          branding={branding}
          badgeLabel={badgeLabel}
          customHostname={customHostname}
        />

        <div className="mx-auto mt-4 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 py-2.5 text-xs text-fg-secondary shadow-2xs">
          <span className="inline-flex items-center gap-2">
            <ShieldIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>
              Protected end-to-end in your browser · No account needed
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-fg">
            <LockIcon className="h-3 w-3 text-accent" />
            <span>Private portal</span>
          </span>
        </div>

        <main className="mx-auto my-6 w-full max-w-3xl sm:my-10">
          {children}
        </main>
      </div>

      <footer className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-6 text-xs text-muted">
        <span>Gateward — A Pineforge Digital product</span>
        <span>Protected end-to-end · Automatically deletes on schedule</span>
      </footer>
    </div>
  );
}
