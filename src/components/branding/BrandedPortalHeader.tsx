import Link from "next/link";
import { Badge, ShieldIcon } from "@/components/ui";
import type { BrandingConfig } from "@/lib/settings/branding";

interface BrandedPortalHeaderProps {
  branding: BrandingConfig | null;
  badgeLabel: string;
  customHostname?: string | null;
}

export function BrandedPortalHeader({
  branding,
  badgeLabel,
  customHostname = null,
}: BrandedPortalHeaderProps) {
  const hasCustomIdentity = Boolean(
    branding && (branding.orgName || branding.brandLogoUrl),
  );

  return (
    <header className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-4 border-b border-border/80 pb-5">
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
                className="h-9 w-auto max-w-[140px] shrink-0 rounded-lg border border-border bg-surface object-contain p-1 shadow-2xs"
              />
            </>
          ) : (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-2xs">
              <ShieldIcon className="h-3.5 w-3.5" />
            </span>
          )}

          <div className="min-w-0">
            <p className="truncate font-display text-sm font-semibold tracking-tight text-fg">
              {branding.orgName ?? "Encrypted Transfer"}
            </p>
            <p className="text-[11px] text-muted">
              Secured by <span className="font-medium text-accent">Gateward</span>
            </p>
          </div>
        </div>
      ) : (
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg shadow-2xs">
            <ShieldIcon className="h-3.5 w-3.5" />
          </span>
          <span className="font-display text-base font-semibold tracking-tight text-fg">
            Gateward
          </span>
        </Link>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {customHostname && (
          <Badge variant="info" size="sm" dot>
            Verified domain · {customHostname}
          </Badge>
        )}
        <Badge variant="neutral" size="sm">
          {badgeLabel}
        </Badge>
      </div>
    </header>
  );
}
