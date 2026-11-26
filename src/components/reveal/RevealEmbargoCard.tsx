"use client";

import { AlertBanner, Badge, Card } from "@/components/ui";

interface RevealEmbargoCardProps {
  availableAt: string;
  nowMs: number;
}

export function RevealEmbargoCard({
  availableAt,
  nowMs,
}: RevealEmbargoCardProps) {
  const remainingSec = Math.max(
    0,
    Math.ceil((new Date(availableAt).getTime() - nowMs) / 1000),
  );

  return (
    <Card variant="warning" padding="lg">
      <Badge variant="warning" size="sm" dot>
        Scheduled delivery · Opens soon
      </Badge>
      <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
        This delivery opens at its scheduled time
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
        The sender scheduled this delivery to unlock at{" "}
        <span className="font-medium text-fg">
          {new Date(availableAt).toLocaleString()}
        </span>
        . It will open automatically once that time arrives.
      </p>
      <AlertBanner variant="warning" className="mt-5">
        <span>
          Time remaining until unlock:{" "}
          <strong className="font-mono text-fg">{remainingSec}s</strong>
        </span>
      </AlertBanner>
    </Card>
  );
}
