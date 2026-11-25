import Link from "next/link";
import { Badge, ThemeToggle } from "@/components/ui";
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
    <header className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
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
                className="h-9 w-auto max-w-[140px] shrink-0 rounded-md border border-border bg-surface object-contain p-1"
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-3 w-3 shrink-0 rounded-full bg-accent"
            />
          )}

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-fg">
              {branding.orgName ?? "Encrypted Transfer"}
            </p>
            <p className="font-mono text-[10px] tracking-wider text-muted uppercase">
              Secured by <span className="text-accent">Gateward</span>
            </p>
          </div>
        </div>
      ) : (
        <Link href="/" className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-fg uppercase">
            Gateward
          </span>
        </Link>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        {customHostname && (
          <Badge variant="info" size="sm" dot>
            Verified Custom Domain · {customHostname}
          </Badge>
        )}
        <Badge variant="neutral" size="sm">
          {badgeLabel}
        </Badge>
        <ThemeToggle compact />
      </div>
    </header>
  );
}
