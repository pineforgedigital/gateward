import Link from "next/link";
import type { BrandingConfig } from "@/lib/settings/branding";

interface BrandedPortalHeaderProps {
  branding: BrandingConfig | null;
  badgeLabel: string;
}

export function BrandedPortalHeader({
  branding,
  badgeLabel,
}: BrandedPortalHeaderProps) {
  const hasCustomIdentity = Boolean(
    branding && (branding.orgName || branding.brandLogoUrl),
  );

  return (
    <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 border-b border-border pb-6">
      {hasCustomIdentity && branding ? (
        <div className="flex min-w-0 items-center gap-3">
          {branding.brandLogoUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={branding.brandLogoUrl}
                alt={
                  branding.orgName
                    ? `${branding.orgName} logo`
                    : "Organization logo"
                }
                className="h-8 w-auto max-w-[140px] shrink-0 rounded border border-border/60 bg-surface object-contain p-0.5"
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-3 w-3 shrink-0 rounded-full bg-accent"
            />
          )}

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-zinc-100">
              {branding.orgName ?? "Encrypted Transfer"}
            </p>
            <p className="font-mono text-[10px] tracking-wider text-muted uppercase">
              Secured by{" "}
              <span className="text-accent">Gateward</span>
            </p>
          </div>
        </div>
      ) : (
        <Link href="/" className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
            Gateward
          </span>
        </Link>
      )}

      <span className="shrink-0 font-mono text-xs text-muted uppercase">
        {badgeLabel}
      </span>
    </header>
  );
}
