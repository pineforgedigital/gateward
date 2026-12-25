"use client";

import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { AlertBanner, Badge, Card } from "@/components/ui";

interface RevealEmbargoCardProps {
  availableAt: string;
  nowMs: number;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || parts.length > 0) parts.push(`${hours}h`);
  if (mins > 0 || parts.length > 0) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return parts.join(" ");
}

export function RevealEmbargoCard({
  availableAt,
  nowMs,
}: RevealEmbargoCardProps) {
  const { locale, t } = useRecipientLocale();
  const e = t.reveal.embargo;
  const remainingSec = Math.max(
    0,
    Math.ceil((new Date(availableAt).getTime() - nowMs) / 1000),
  );

  return (
    <Card variant="warning" padding="lg" className="gw-shadow-hero">
      <Badge variant="warning" size="sm" dot>
        {e.badge}
      </Badge>
      <h1 className="mt-3 font-display text-xl font-semibold tracking-[-0.025em] text-fg sm:text-2xl">
        {e.heading}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
        {e.bodyBeforeDate}{" "}
        <span className="font-medium text-fg">
          {new Date(availableAt).toLocaleString(locale)}
        </span>
        {e.bodyAfterDate}
      </p>
      <AlertBanner variant="warning" className="mt-5">
        <span>
          {e.timeRemaining}{" "}
          <strong className="font-sans tabular-nums text-fg">
            {formatCountdown(remainingSec)}
          </strong>
        </span>
      </AlertBanner>
    </Card>
  );
}
