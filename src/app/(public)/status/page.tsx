import type { Metadata } from "next";
import Link from "next/link";
import { MarketingBreadcrumbs } from "@/components/public/marketing/MarketingPrimitives";
import {
  AlertBanner,
  Badge,
  type BadgeVariant,
  Card,
  SectionHeader,
} from "@/components/ui";
import {
  loadPublicStatusSnapshot,
  type PublicComponentState,
} from "@/lib/status/public-status";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "System Status | Gateward",
  description:
    "Live operational status for Gateward web application, encrypted storage, background delivery, and email services.",
  openGraph: {
    title: "System Status | Gateward",
    description:
      "Check real-time availability and maintenance notices for Gateward.",
    type: "website",
  },
};

function stateBadgeVariant(state: PublicComponentState): BadgeVariant {
  switch (state) {
    case "operational":
      return "success";
    case "maintenance":
      return "accent";
    case "degraded":
      return "warning";
    case "unavailable":
      return "danger";
  }
}

function stateBadgeLabel(state: PublicComponentState): string {
  switch (state) {
    case "operational":
      return "Operational";
    case "maintenance":
      return "Maintenance";
    case "degraded":
      return "Degraded";
    case "unavailable":
      return "Unavailable";
  }
}

function formatUtcTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return `${parsed.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export default async function PublicStatusPage() {
  const snapshot = await loadPublicStatusSnapshot();

  const pausedDescriptions: string[] = [];
  if (snapshot.pausedControls.signupsPaused) {
    pausedDescriptions.push("new account signups");
  }
  if (snapshot.pausedControls.guestUploadsPaused) {
    pausedDescriptions.push("anonymous/guest uploads");
  }
  if (snapshot.pausedControls.workspaceWritesPaused) {
    pausedDescriptions.push("new workspace transfers & rooms");
  }

  return (
    <div className="gw-animate-in mx-auto w-full max-w-4xl space-y-8 px-4 py-12 sm:px-6">
      <MarketingBreadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "System Status" },
        ]}
      />
      <SectionHeader
        eyebrow="System status"
        title="Gateward service status"
        description="Current availability across our zero-knowledge transfer infrastructure and scheduled maintenance windows."
      />

      <nav
        aria-label="Trust center sections"
        className="flex flex-wrap items-center gap-2"
      >
        <Link
          href="/security"
          className="rounded-lg border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
        >
          Security Architecture
        </Link>
        <Link
          href="/verify"
          className="rounded-lg border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
        >
          Verification Tools
        </Link>
        <Link
          href="/status"
          aria-current="page"
          className="rounded-lg border border-accent bg-accent-soft px-3.5 py-1.5 text-xs font-semibold text-accent"
        >
          System Status
        </Link>
        <Link
          href="/legal/dpa"
          className="rounded-lg border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
        >
          DPA &amp; Privacy
        </Link>
      </nav>

      {snapshot.announcement && (
        <AlertBanner
          variant={
            snapshot.announcement.level === "critical"
              ? "danger"
              : snapshot.announcement.level === "warning"
                ? "warning"
                : "info"
          }
          title="Service notice"
        >
          <p>{snapshot.announcement.message}</p>
          {snapshot.announcement.ctaHref && (
            <p className="mt-1.5 text-xs">
              {snapshot.announcement.ctaHref.startsWith("/") ? (
                <Link
                  href={snapshot.announcement.ctaHref}
                  className="font-semibold underline underline-offset-2"
                >
                  {snapshot.announcement.ctaLabel ?? "View details"}
                </Link>
              ) : (
                <a
                  href={snapshot.announcement.ctaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline underline-offset-2"
                >
                  {snapshot.announcement.ctaLabel ?? "View details"}
                </a>
              )}
            </p>
          )}
        </AlertBanner>
      )}

      <Card padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge
                variant={stateBadgeVariant(snapshot.overallState)}
                size="md"
                dot
              >
                {stateBadgeLabel(snapshot.overallState)}
              </Badge>
              <h2 className="font-display text-lg font-semibold text-fg">
                {snapshot.overallLabel}
              </h2>
            </div>
            <p className="text-xs text-muted">
              Last checked:{" "}
              <span className="font-mono text-fg-secondary">
                {formatUtcTimestamp(snapshot.checkedAt)}
              </span>
            </p>
          </div>
          <a
            href="/status"
            className="text-xs font-medium text-accent underline-offset-2 hover:underline"
          >
            Refresh status
          </a>
        </div>

        {snapshot.maintenance.state === "active" && (
          <AlertBanner
            variant="warning"
            title={
              snapshot.maintenance.scope === "read_only"
                ? "Read-only maintenance in progress"
                : snapshot.maintenance.scope === "workspace_only"
                  ? "Workspace maintenance in progress"
                  : "Maintenance in progress"
            }
          >
            <p>
              {snapshot.maintenance.message ??
                "Gateward is undergoing scheduled maintenance. Existing encrypted links and keys remain untouched."}
            </p>
            {snapshot.maintenance.endsAt && (
              <p className="mt-1 text-xs">
                Estimated completion:{" "}
                <span className="font-mono">
                  {formatUtcTimestamp(snapshot.maintenance.endsAt)}
                </span>
              </p>
            )}
          </AlertBanner>
        )}

        {(snapshot.maintenance.state === "countdown" ||
          snapshot.maintenance.state === "scheduled") && (
          <AlertBanner
            variant="info"
            title={
              snapshot.maintenance.state === "countdown"
                ? "Scheduled maintenance starting shortly"
                : "Planned maintenance scheduled"
            }
          >
            <p>
              {snapshot.maintenance.message ??
                "Scheduled maintenance is planned."}
            </p>
            {(snapshot.maintenance.startsAt || snapshot.maintenance.endsAt) && (
              <p className="mt-1 text-xs">
                {snapshot.maintenance.startsAt && (
                  <>
                    Window starts:{" "}
                    <span className="font-mono">
                      {formatUtcTimestamp(snapshot.maintenance.startsAt)}
                    </span>
                  </>
                )}
                {snapshot.maintenance.startsAt && snapshot.maintenance.endsAt && " · "}
                {snapshot.maintenance.endsAt && (
                  <>
                    ETA:{" "}
                    <span className="font-mono">
                      {formatUtcTimestamp(snapshot.maintenance.endsAt)}
                    </span>
                  </>
                )}
              </p>
            )}
          </AlertBanner>
        )}

        {pausedDescriptions.length > 0 && (
          <AlertBanner
            variant="warning"
            title="Temporary traffic restrictions active"
          >
            <p>
              The following actions are temporarily paused:{" "}
              {pausedDescriptions.join(", ")}.
            </p>
          </AlertBanner>
        )}
      </Card>

      <section aria-labelledby="components-heading" className="space-y-4">
        <h2
          id="components-heading"
          className="font-display text-base font-semibold text-fg"
        >
          Core components
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          {snapshot.components.map((component) => (
            <Card key={component.id} padding="md" className="space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-fg">
                    {component.name}
                  </h3>
                  <p className="text-xs text-muted">{component.description}</p>
                </div>
                <Badge
                  variant={stateBadgeVariant(component.state)}
                  size="sm"
                  dot
                >
                  {stateBadgeLabel(component.state)}
                </Badge>
              </div>
              <p className="border-t border-border/80 pt-2.5 text-xs leading-relaxed text-fg-secondary">
                {component.summary}
              </p>
            </Card>
          ))}
        </div>
      </section>

      <Card variant="subtle" padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-secondary">
          <p>
            Gateward never stores plaintext files, secrets, or decryption keys
            on our servers.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/security"
              className="font-medium text-accent underline-offset-2 hover:underline"
            >
              Security architecture
            </Link>
            <Link
              href="/help"
              className="font-medium text-accent underline-offset-2 hover:underline"
            >
              Help center
            </Link>
          </div>
        </div>
      </Card>
    </div>
  );
}
