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
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-4 py-8 text-fg sm:px-6 sm:py-10">
      {brandAccentCss && <style nonce={nonce}>{brandAccentCss}</style>}

      <div className="w-full">
        <BrandedPortalHeader
          branding={branding}
          badgeLabel={badgeLabel}
          customHostname={customHostname}
        />

        <div className="mx-auto mt-4 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-subtle px-3.5 py-2 font-mono text-[11px] text-muted">
          <span className="inline-flex items-center gap-2">
            <ShieldIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>
              Encrypted in your browser · Server sees ciphertext only
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-fg-secondary">
            <LockIcon className="h-3 w-3 text-accent" />
            <span>Zero-Signup Portal</span>
          </span>
        </div>

        <main className="mx-auto my-8 w-full max-w-3xl sm:my-10">
          {children}
        </main>
      </div>

      <footer className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 border-t border-border pt-6 text-xs text-muted">
        <span>Gateward — A Pineforge Digital product</span>
        <span className="font-mono text-[11px]">
          Native Web Crypto · AES-256-GCM
        </span>
      </footer>
    </div>
  );
}
