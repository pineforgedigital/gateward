"use client";

import { useRecipientLocale } from "@/components/i18n/RecipientLocaleProvider";
import { AlertBanner, Badge, Card } from "@/components/ui";

interface RevealEmbargoCardProps {
  availableAt: string;
  nowMs: number;
}

export function RevealEmbargoCard({
  availableAt,
  nowMs,
}: RevealEmbargoCardProps) {
  const { t } = useRecipientLocale();
  const e = t.reveal.embargo;
  const remainingSec = Math.max(
    0,
    Math.ceil((new Date(availableAt).getTime() - nowMs) / 1000),
  );

  return (
    <Card variant="warning" padding="lg">
      <Badge variant="warning" size="sm" dot>
        {e.badge}
      </Badge>
      <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
        {e.heading}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
        {e.bodyBeforeDate}{" "}
        <span className="font-medium text-fg">
          {new Date(availableAt).toLocaleString()}
        </span>
        {e.bodyAfterDate}
      </p>
      <AlertBanner variant="warning" className="mt-5">
        <span>
          {e.timeRemaining}{" "}
          <strong className="font-mono text-fg">{remainingSec}s</strong>
        </span>
      </AlertBanner>
    </Card>
  );
}
