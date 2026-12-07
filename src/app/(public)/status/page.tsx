import type { Metadata } from "next";
import Link from "next/link";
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
  title: "System Status — Gateward",
  description:
    "Live operational status for Gateward web application, encrypted storage, background delivery, and email services.",
  openGraph: {
    title: "System Status — Gateward",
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

  return (
    <div className="gw-animate-in mx-auto w-full max-w-4xl space-y-8 px-4 py-12 sm:px-6">
      <SectionHeader
        eyebrow="System status"
        title="Gateward service status"
        description="Current availability across our zero-knowledge transfer infrastructure and scheduled maintenance windows."
      />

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
          <AlertBanner variant="warning" title="Maintenance in progress">
            {snapshot.maintenance.message ??
              "Gateward is undergoing scheduled maintenance. Existing encrypted links and keys remain untouched."}
          </AlertBanner>
        )}

        {snapshot.maintenance.state === "countdown" && (
          <AlertBanner variant="info" title="Scheduled maintenance upcoming">
            <p>
              {snapshot.maintenance.message ??
                "Scheduled maintenance is planned."}
            </p>
            {snapshot.maintenance.startsAt && (
              <p className="mt-1 text-xs">
                Window starts:{" "}
                <span className="font-mono">
                  {formatUtcTimestamp(snapshot.maintenance.startsAt)}
                </span>
              </p>
            )}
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
            <Card key={component.id} padding="md" className="gw-card-lift space-y-2.5">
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
              <p className="border-t border-warm-border/80 pt-2.5 text-xs leading-relaxed text-fg-secondary">
                {component.summary}
              </p>
            </Card>
          ))}
        </div>
      </section>

      <Card variant="subtle" padding="md" className="border-warm-border bg-warm-canvas">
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
